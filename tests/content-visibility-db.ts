import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {APIError, Forbidden, getPayload} from 'payload'
import type {User} from '../payload-types'
import config from '../payload.config'
import {store} from '../auth/google-store'
import {progressEndpoints} from '../progress/endpoints'
import {learnerCourseProgress, readCourseProgress, releasedLessonProgressSnapshot, writeLessonDuration, writePlaybackPosition, writeProgress} from '../progress/postgres'
import {enrollStudent} from '../students/postgres'
import {defaultQuestions} from '../surveys/domain'
import {readableLessonCourses, readLearnerSurveyComparison, submitSurvey} from '../surveys/postgres'

const dbUrl = process.env.DATABASE_URL
if (!dbUrl) throw new Error('DATABASE_URL is required')
const host = new URL(dbUrl).hostname
if (host !== '127.0.0.1') throw new Error('Refusing to run against non-loopback DATABASE_URL host')

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const nonce = randomBytes(3).toString('hex')
const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const day = 24 * 60 * 60 * 1000
const past = new Date(Date.now() - day).toISOString()
const future = new Date(Date.now() + day).toISOString()
const capturedAt = Date.now() - 60_000

type LessonCase = {name: string; state: 'draft' | 'published'; publishAt: string | null; released: boolean}
const lessonCases: LessonCase[] = [
  {name: 'draft-null', state: 'draft', publishAt: null, released: false},
  {name: 'draft-past', state: 'draft', publishAt: past, released: false},
  {name: 'draft-future', state: 'draft', publishAt: future, released: false},
  {name: 'pub-null', state: 'published', publishAt: null, released: true},
  {name: 'pub-past', state: 'published', publishAt: past, released: true},
  {name: 'pub-future', state: 'published', publishAt: future, released: false},
]

type ActorKind = 'active' | 'revoked' | 'absent'
type Actor = {kind: ActorKind; id: number; user: User}
type CourseFixture = {kind: 'draft' | 'published'; id: number; lessons: Array<LessonCase & {id: number}>}

async function findDocs<T extends {id: number | string}>(fn: () => Promise<{docs: T[]}>): Promise<T[]> {
  try {
    const result = await fn()
    return result.docs
  } catch (err) {
    if (err instanceof Forbidden) return []
    throw err
  }
}

function sortedIds(items: Array<{id: number | string}>) {
  return items.map(item => Number(item.id)).sort((a, b) => a - b)
}

try {
  const courseDefs = [
    {kind: 'draft' as const, title: `VIS draft ${stamp}-${nonce}`},
    {kind: 'published' as const, title: `VIS published ${stamp}-${nonce}`},
  ]
  const courses: CourseFixture[] = []
  for (const def of courseDefs) {
    const course = await payload.create({
      collection: 'courses',
      overrideAccess: true,
      data: {
        title: def.title,
        format: 'video',
        state: 'draft',
        surveyEnabled: true,
        surveyRequired: false,
        surveyQuestions: defaultQuestions,
      },
    })
    const courseId = Number(course.id)
    const lessons: CourseFixture['lessons'] = []
    for (const [index, lessonCase] of lessonCases.entries()) {
      const lesson = await payload.create({
        collection: 'lessons',
        overrideAccess: true,
        data: {
          course: courseId,
          title: `VIS ${def.kind} ${lessonCase.name} ${stamp}-${nonce}`,
          position: (index + 1) * 10,
          state: lessonCase.state,
          youtubeUrl: video,
          ...(lessonCase.publishAt ? {publishAt: lessonCase.publishAt} : {}),
        },
      })
      lessons.push({...lessonCase, id: Number(lesson.id)})
    }
    if (def.kind === 'published') {
      await payload.update({collection: 'courses', id: courseId, overrideAccess: true, data: {state: 'published'}})
    }
    courses.push({kind: def.kind, id: courseId, lessons})
  }

  const actors: Actor[] = []
  for (const kind of ['active', 'revoked', 'absent'] as const) {
    const enrolled = await enrollStudent(db, {
      email: `vis-${kind}-${stamp}-${nonce}@example.invalid`,
      name: `VIS ${kind} ${stamp}`,
      source: 'manual',
      courseIds: kind === 'absent' ? [] : courses.map(course => course.id),
    })
    assert.ok(enrolled.studentId, `missing studentId for ${kind}`)
    const id = enrolled.studentId
    if (kind === 'revoked') {
      for (const course of courses) {
        const result = await db.query(
          'UPDATE enrollments SET revoked_at=now(), revoked_reason=$3, updated_at=now() WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL RETURNING id',
          [id, course.id, 'visibility-matrix'],
        )
        assert.equal(result.rowCount, 1, `expected one revoked enrollment for ${kind}/${course.kind}`)
      }
    }
    const user = (await payload.findByID({collection: 'users', id, overrideAccess: true})) as User
    actors.push({kind, id, user})
  }

  const active = actors.find(actor => actor.kind === 'active')
  const revoked = actors.find(actor => actor.kind === 'revoked')
  const absent = actors.find(actor => actor.kind === 'absent')
  assert.ok(active && revoked && absent)

  let surveyChecks = 0
  for (const actor of actors) {
    for (const course of courses) {
      const result = await submitSurvey(db, {id: actor.id, role: 'learner'}, course.id, 'before', {skip: true, version: 'ignored', answers: null})
      const expected = actor.kind === 'active' && course.kind === 'published' ? 'ok' : 'forbidden'
      assert.equal(result, expected, `submitSurvey(${actor.kind},${course.kind})`)
      surveyChecks++
    }
  }

  // Synthetic metadata-only media attached to every fixture lesson (no object upload/download).
  const mediaByLesson = new Map<number, number>()
  for (const course of courses) {
    for (const lesson of course.lessons) {
      const filename = `vis-${course.kind}-${lesson.name}-${stamp}-${nonce}.pdf`
      const inserted = await db.query<{id: number}>(
        `INSERT INTO media (course_id, filename, mime_type, filesize, created_at, updated_at)
         VALUES ($1,$2,'application/pdf',1,now(),now()) RETURNING id`,
        [course.id, filename],
      )
      const mediaId = Number(inserted.rows[0].id)
      await db.query('UPDATE lessons SET attachment_id=$1, updated_at=now() WHERE id=$2', [mediaId, lesson.id])
      mediaByLesson.set(lesson.id, mediaId)
    }
  }
  const fixtureMediaIds = [...mediaByLesson.values()].sort((a, b) => a - b)

  // Synthetic AFTER responses for all actors/courses: rows would produce a comparison if the
  // course gate were missing, but the real reader must still enforce the raw course grant path.
  const afterQuestions = JSON.stringify(defaultQuestions)
  const afterAnswers = JSON.stringify([4])
  for (const actor of actors) {
    for (const course of courses) {
      await db.query(
        `INSERT INTO survey_responses (legacy_course_stage,user_id, course_id, stage, questions, answers)
         VALUES (true,$1,$2,'after',$3,$4)
         ON CONFLICT (user_id, course_id, stage) WHERE legacy_course_stage IS TRUE AND course_id IS NOT NULL AND stage IN ('before','after') DO NOTHING`,
        [actor.id, course.id, afterQuestions, afterAnswers],
      )
    }
  }
  let surveyComparisonChecks = 0
  for (const actor of actors) {
    for (const course of courses) {
      const comparison = await readLearnerSurveyComparison(db, {id: actor.id, role: actor.user.role, disabled: actor.user.disabled}, course.id)
      const expectedNonNull = actor.kind === 'active' && course.kind === 'published'
      if (expectedNonNull) {
        assert.ok(comparison, `readLearnerSurveyComparison(${actor.kind},${course.kind}) expected non-null`)
        assert.equal(comparison.beforeMissing, true, `readLearnerSurveyComparison(${actor.kind},${course.kind}) beforeMissing`)
        assert.equal(comparison.pairs.length > 0, true, `readLearnerSurveyComparison(${actor.kind},${course.kind}) pairs`)
      } else {
        assert.equal(comparison, null, `readLearnerSurveyComparison(${actor.kind},${course.kind})`)
      }
      surveyComparisonChecks++
    }
  }

  let mediaChecks = 0
  for (const actor of actors) {
    for (const course of courses) {
      const expectedLessonIds = actor.kind === 'active' && course.kind === 'published'
        ? course.lessons.filter(lesson => lesson.released).map(lesson => lesson.id)
        : []
      const expectedMediaIds = expectedLessonIds
        .map(id => mediaByLesson.get(id))
        .filter((id): id is number => typeof id === 'number')
        .sort((a, b) => a - b)
      const mediaDocs = await findDocs(() => payload.find({
        collection: 'media',
        user: actor.user,
        overrideAccess: false,
        depth: 0,
        pagination: false,
        where: {and: [{id: {in: fixtureMediaIds}}, {course: {equals: course.id}}]},
      }))
      assert.deepEqual(sortedIds(mediaDocs), expectedMediaIds, `media.find(${actor.kind},${course.kind})`)
      for (const doc of mediaDocs) {
        const relation = (doc as {course?: unknown}).course
        const relationId = typeof relation === 'object' && relation !== null ? Number((relation as {id?: unknown}).id) : Number(relation)
        assert.equal(relationId, course.id, `media course(${actor.kind},${course.kind})`)
        assert.ok(expectedMediaIds.includes(Number(doc.id)), `media doc must be allowed fixture(${actor.kind},${course.kind})`)
      }
      mediaChecks++
    }
  }

  const publishedCourse = courses.find(course => course.kind === 'published')
  const draftCourse = courses.find(course => course.kind === 'draft')
  assert.ok(publishedCourse && draftCourse)

  let courseGateChecks = 0
  let lessonCaseChecks = 0
  let snapshotChecks = 0
  let writeChecks = 0

  for (const actor of actors) {
    const readable = await readableLessonCourses(db, actor.id)
    const readableSet = new Set(readable)
    for (const course of courses) {
      const canRead = await store(payload).canReadCourse(actor.id, course.id)
      // Active enrollment on a published course is the only allowed access in this matrix.
      const expectedCourseAccess = actor.kind === 'active' && course.kind === 'published'
      assert.equal(canRead, expectedCourseAccess, `canReadCourse(${actor.kind},${course.kind})`)
      assert.equal(readableSet.has(course.id), expectedCourseAccess, `readableLessonCourses(${actor.kind},${course.kind})`)

      const courseDocs = await findDocs(() => payload.find({
        collection: 'courses',
        user: actor.user,
        overrideAccess: false,
        depth: 0,
        pagination: false,
        where: {id: {equals: course.id}},
      }))
      const lessonDocs = await findDocs(() => payload.find({
        collection: 'lessons',
        user: actor.user,
        overrideAccess: false,
        depth: 0,
        pagination: false,
        where: {course: {equals: course.id}},
      }))

      const expectedCourseIds = expectedCourseAccess ? [course.id] : []
      const expectedLessonIds = expectedCourseAccess ? course.lessons.filter(lesson => lesson.released).map(lesson => lesson.id) : []
      assert.deepEqual(sortedIds(courseDocs), [...expectedCourseIds].sort((a, b) => a - b), `courses.find(${actor.kind},${course.kind})`)
      assert.deepEqual(sortedIds(lessonDocs), [...expectedLessonIds].sort((a, b) => a - b), `lessons.find(${actor.kind},${course.kind})`)
      for (const doc of courseDocs) assert.equal(Number(doc.id), course.id, 'course doc must belong to fixture course')
      for (const doc of lessonDocs) {
        const relation = (doc as {course?: unknown}).course
        const relationId = typeof relation === 'object' && relation !== null ? Number((relation as {id?: unknown}).id) : Number(relation)
        assert.equal(relationId, course.id, 'lesson doc must belong to fixture course')
        assert.ok(expectedLessonIds.includes(Number(doc.id)), 'lesson doc must be an allowed released fixture')
      }
      courseGateChecks++

      const snapshot = await releasedLessonProgressSnapshot(db, actor.id, [course.id])
      const summary = readCourseProgress(await learnerCourseProgress(db, actor.id, [course.id]), course.id)
      const snapshotLessonIds = snapshot.lessons.map(row => row.lesson_id).sort((a, b) => a - b)
      assert.deepEqual(snapshotLessonIds, [...expectedLessonIds].sort((a, b) => a - b), `snapshot(${actor.kind},${course.kind})`)
      for (const row of snapshot.lessons) {
        assert.equal(row.course_id, course.id, 'snapshot row course must match')
        assert.ok(expectedLessonIds.includes(row.lesson_id), 'snapshot row must be allowed released lesson')
      }
      if (expectedCourseAccess) {
        const hasFuturePublished = course.lessons.some(lesson => lesson.state === 'published' && lesson.publishAt === future)
        assert.equal(snapshot.scheduledCourseIds.has(course.id), hasFuturePublished, `scheduledCourseIds(${actor.kind},${course.kind})`)
        assert.equal(summary.total, expectedLessonIds.length, `summary.total(${actor.kind},${course.kind})`)
        assert.equal(summary.complete, false, `summary.complete(${actor.kind},${course.kind})`)
      } else {
        assert.equal(snapshot.scheduledCourseIds.has(course.id), false, `scheduledCourseIds absent(${actor.kind},${course.kind})`)
        assert.equal(summary.total, 0, `summary.total empty(${actor.kind},${course.kind})`)
        assert.equal(summary.percent, 0, `summary.percent empty(${actor.kind},${course.kind})`)
      }
      snapshotChecks++

      for (const lesson of course.lessons) {
        const allowed = expectedCourseAccess && lesson.released
        const progress = await writeProgress(db, actor.user, course.id, lesson.id, 'view')
        const playback = await writePlaybackPosition(db, actor.user, course.id, lesson.id, 30, capturedAt)
        const duration = await writeLessonDuration(db, actor.user, course.id, lesson.id, 120)
        if (allowed) {
          assert.equal(progress?.status === 'in_progress' || progress?.status === 'completed', true, `writeProgress allowed(${actor.kind},${course.kind},${lesson.name})`)
          assert.equal(playback?.lastPositionSeconds, 30, `writePlaybackPosition allowed(${actor.kind},${course.kind},${lesson.name})`)
          assert.equal(duration?.durationSeconds, 120, `writeLessonDuration allowed(${actor.kind},${course.kind},${lesson.name})`)
        } else {
          assert.equal(progress, null, `writeProgress denied(${actor.kind},${course.kind},${lesson.name})`)
          assert.equal(playback, null, `writePlaybackPosition denied(${actor.kind},${course.kind},${lesson.name})`)
          assert.equal(duration, null, `writeLessonDuration denied(${actor.kind},${course.kind},${lesson.name})`)
        }
        lessonCaseChecks++
        writeChecks += 3
      }
    }
  }

  // The published course has one future published lesson: scheduled semantics must be visible to active enrollment only.
  const activePublishedSnapshot = await releasedLessonProgressSnapshot(db, active.id, [publishedCourse.id])
  assert.equal(activePublishedSnapshot.scheduledCourseIds.has(publishedCourse.id), true)
  assert.equal(activePublishedSnapshot.lessons.some(row => row.lesson_id === publishedCourse.lessons.find(l => l.name === 'pub-future')?.id), false)
  assert.equal(activePublishedSnapshot.lessons.some(row => row.lesson_id === publishedCourse.lessons.find(l => l.name === 'pub-null')?.id), true)
  const absentPublishedSnapshot = await releasedLessonProgressSnapshot(db, absent.id, [publishedCourse.id])
  assert.equal(absentPublishedSnapshot.scheduledCourseIds.size, 0)
  assert.equal(absentPublishedSnapshot.lessons.length, 0)

  // Draft course must never leak through course/lesson reads or progress snapshots, even for active enrollment.
  const activeDraftSnapshot = await releasedLessonProgressSnapshot(db, active.id, [draftCourse.id])
  assert.equal(activeDraftSnapshot.lessons.length, 0)
  assert.equal(activeDraftSnapshot.scheduledCourseIds.size, 0)

  // Anonymous access: scoped to fixture course IDs only, no leaked docs.
  let anonymousChecks = 0
  for (const course of courses) {
    const anonCourses = await findDocs(() => payload.find({
      collection: 'courses', user: undefined, overrideAccess: false, depth: 0, pagination: false,
      where: {id: {equals: course.id}},
    }))
    const anonLessons = await findDocs(() => payload.find({
      collection: 'lessons', user: undefined, overrideAccess: false, depth: 0, pagination: false,
      where: {course: {equals: course.id}},
    }))
    const anonMedia = await findDocs(() => payload.find({
      collection: 'media', user: undefined, overrideAccess: false, depth: 0, pagination: false,
      where: {and: [{id: {in: fixtureMediaIds}}, {course: {equals: course.id}}]},
    }))
    assert.deepEqual(sortedIds(anonCourses), [], `anon courses(${course.kind})`)
    assert.deepEqual(sortedIds(anonLessons), [], `anon lessons(${course.kind})`)
    assert.deepEqual(sortedIds(anonMedia), [], `anon media(${course.kind})`)
    anonymousChecks += 3
  }

  // Admin progress report/export: raw SQL path, scoped to fixture IDs only.
  const reportEndpoint = progressEndpoints.find(endpoint => endpoint.path === '/progress-report' && endpoint.method === 'get')
  assert.ok(reportEndpoint, 'progress-report endpoint present')
  const reportHandler = reportEndpoint.handler
  const adminReport = async (path: string, user: unknown) => {
    const req = {user, url: `https://test.example.invalid${path}`, payload} as unknown as Parameters<typeof reportHandler>[0]
    return reportHandler(req)
  }

  type ProgressReportRow = {id: number; total: number; completed: number; percent: number; label: string; lastActivity: string | null}
  type LearnerProgressRow = {id: number; total: number; completed: number; percent: number}

  let adminReportChecks = 0
  for (const course of courses) {
    const response = await adminReport(`/admin/api/progress-report?scope=course&id=${course.id}`, {role: 'admin', disabled: false})
    assert.ok(response instanceof Response)
    const body = await response.json() as {rows: ProgressReportRow[]; more: boolean}
    const rows: ProgressReportRow[] = body.rows.filter((row: ProgressReportRow) => row.id === active.id)
    assert.equal(body.more, false, `progress-report course more(${course.kind})`)
    assert.deepEqual(rows.map((row: ProgressReportRow) => ({id: row.id, total: row.total, completed: row.completed, percent: row.percent})), course.kind === 'published' ? [
      {id: active.id, total: 2, completed: 0, percent: 0},
    ] : [], `progress-report course(${course.kind})`)
    assert.equal(rows.length, course.kind === 'published' ? 1 : 0, `progress-report course row count(${course.kind})`)
    adminReportChecks += 4
  }

  const activeLearnerResponse = await adminReport(`/admin/api/progress-report?scope=learner&id=${active.id}`, {role: 'admin', disabled: false})
  const activeLearnerBody = await activeLearnerResponse.json() as {rows: LearnerProgressRow[]; more: boolean}
  const activeLearnerRows: LearnerProgressRow[] = activeLearnerBody.rows.filter((row: LearnerProgressRow) => row.id === draftCourse.id || row.id === publishedCourse.id)
  assert.deepEqual(
    activeLearnerRows.map((row: LearnerProgressRow) => ({id: row.id, total: row.total, completed: row.completed, percent: row.percent})).sort((a, b) => a.id - b.id),
    [
      {id: publishedCourse.id, total: 2, completed: 0, percent: 0},
    ].sort((a, b) => a.id - b.id),
    'progress-report learner(active)',
  )
  adminReportChecks++

  for (const actor of [revoked, absent]) {
    const response = await adminReport(`/admin/api/progress-report?scope=learner&id=${actor.id}`, {role: 'admin', disabled: false})
    const body = await response.json() as {rows: Array<{id: number}>; more: boolean}
    const rows: Array<{id: number}> = body.rows.filter((row: {id: number}) => row.id === draftCourse.id || row.id === publishedCourse.id)
    assert.deepEqual(rows, [], `progress-report learner(${actor.kind})`)
    adminReportChecks++
  }

  const csvResponse = await adminReport(`/admin/api/progress-report?scope=course&id=${publishedCourse.id}&export=csv`, {role: 'admin', disabled: false})
  assert.ok(csvResponse instanceof Response)
  assert.equal(csvResponse.headers.get('Content-Type'), 'text/csv; charset=utf-8')
  assert.equal(csvResponse.headers.get('Content-Disposition'), 'attachment; filename="course-progress.csv"')
  const csvText = await csvResponse.text()
  const csvLines = csvText.trimEnd().split(/\r?\n/)
  assert.deepEqual(csvLines[0], '"Learner","Completion","Lessons completed","Last activity"', 'progress-report csv header')
  assert.equal(csvLines.length, 2, 'progress-report csv row count')
  adminReportChecks += 5

  await assert.rejects(
    () => adminReport(`/admin/api/progress-report?scope=course&id=${publishedCourse.id}`, {role: 'learner', disabled: false}),
    (err: unknown) => err instanceof APIError && (err as {status?: number}).status === 403,
    'progress-report learner denied',
  )
  adminReportChecks++

  console.log(`PASS content-visibility-db: courses=${courses.length} lessonsPerCourse=${lessonCases.length} actors=${actors.length} surveyChecks=${surveyChecks} courseGateChecks=${courseGateChecks} snapshotChecks=${snapshotChecks} lessonCaseChecks=${lessonCaseChecks} writeChecks=${writeChecks} surveyComparisonChecks=${surveyComparisonChecks} mediaChecks=${mediaChecks} anonymousChecks=${anonymousChecks} adminReportChecks=${adminReportChecks}`)
} finally {
  await payload.destroy()
}
