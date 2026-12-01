import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {getPayload} from 'payload'
import config from '../payload.config'
import {learnerCourseProgress, readCourseProgress, releasedLessonProgressSnapshot, writeProgress} from '../progress/postgres'
import {enrollStudent} from '../students/postgres'
import {defaultQuestions} from '../surveys/domain'
import {readLearnerSurvey, submitSurvey} from '../surveys/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const nonce = randomBytes(3).toString('hex')
const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const hour = 3_600_000

try {
  const course = await payload.create({collection: 'courses', data: {title: 'S6 publishAt ' + stamp, format: 'video', state: 'draft'}})
  const courseId = course.id as number
  const lesson = (title: string, position: number, extra: Record<string, unknown> = {}) =>
    payload.create({collection: 'lessons', overrideAccess: true,
      data: {course: courseId, title, position, state: 'published', youtubeUrl: video, ...extra}})

  const ready = await lesson('S6 already visible ' + stamp, 10)
  const past = await lesson('S6 past ' + stamp, 20, {publishAt: new Date(Date.now() - hour).toISOString()})
  const future = await lesson('S6 future ' + stamp, 30, {publishAt: new Date(Date.now() + hour).toISOString()})
  const draft = await lesson('S6 draft ' + stamp, 40, {state: 'draft', publishAt: new Date(Date.now() - hour).toISOString()})

  await payload.update({collection: 'courses', id: courseId, data: {state: 'published'}})

  const enrolled = await enrollStudent(db, {
    email: `s6-learner-${stamp}-${nonce}@example.invalid`,
    name: 'לומד סינתטי S6', source: 'manual', courseIds: [courseId],
  })
  assert.ok(enrolled.studentId)
  const learner = await payload.findByID({collection: 'users', id: enrolled.studentId, overrideAccess: true, depth: 0})
  const actor = {id: enrolled.studentId, role: 'learner' as const}

  const visibleTo = (user: typeof learner) => payload.find({
    collection: 'lessons', user, overrideAccess: false, depth: 0, pagination: false,
    where: {course: {equals: courseId}},
  })

  const asLearner = await visibleTo(learner)
  const learnerIds = asLearner.docs.map(doc => doc.id).sort((a, b) => Number(a) - Number(b))
  assert.deepEqual(learnerIds, [ready.id, past.id].sort((a, b) => Number(a) - Number(b)))
  assert.equal(asLearner.docs.some(doc => doc.id === future.id || doc.id === draft.id), false)
  for (const doc of asLearner.docs) {
    assert.ok(doc.youtubeUrl)
  }
  const hidden = await payload.find({
    collection: 'lessons', user: learner, overrideAccess: false, depth: 0, limit: 1,
    where: {id: {equals: future.id}},
  })
  assert.equal(hidden.docs.length, 0)
  assert.equal(JSON.stringify(hidden).includes(String(future.youtubeUrl)), false)
  assert.equal(JSON.stringify(asLearner).includes('S6 future'), false)

  const asAdmin = await payload.find({
    collection: 'lessons', overrideAccess: true, depth: 0, pagination: false,
    where: {id: {equals: future.id}},
  })
  assert.equal(asAdmin.docs.length, 1)
  assert.equal(asAdmin.docs[0].youtubeUrl, video)
  assert.ok(asAdmin.docs[0].publishAt)

  const summary = readCourseProgress(await learnerCourseProgress(db, actor.id, [courseId]), courseId)
  assert.equal(summary.total, 2)
  assert.equal(summary.percent, 0)
  assert.equal(await writeProgress(db, actor, courseId, future.id as number, 'complete'), null)
  assert.equal(await writeProgress(db, actor, courseId, draft.id as number, 'complete'), null)
  const viewed = await writeProgress(db, actor, courseId, ready.id as number, 'complete')
  assert.equal(viewed?.status, 'completed')
  assert.equal(viewed?.summary.total, 2)
  assert.equal(viewed?.summary.percent, 50)

  await payload.update({collection: 'lessons', id: future.id, data: {publishAt: new Date(Date.now() - 1000).toISOString()}})
  const opened = readCourseProgress(await learnerCourseProgress(db, actor.id, [courseId]), courseId)
  assert.equal(opened.total, 3)
  const listed = await visibleTo(learner)
  assert.equal(listed.docs.some(doc => doc.id === future.id), true)

  // Finding 1: media metadata/download access follows lesson release + shared-attachment rule.
  // Insert metadata only: google-db-proof runs as APP_ENV=production, which sends Payload
  // uploads to the Cloudflare R2 endpoint and ignores the local R2 fixture.
  const insertMedia = async (name: string) => {
    const filename = name
    const url = `/api/media/file/${filename}`
    const {rows} = await db.query<{id: number; filename: string; url: string}>(`
      INSERT INTO media (course_id, filename, mime_type, filesize, url, prefix, updated_at, created_at)
      VALUES ($1, $2, 'application/pdf', 128, $3, '', now(), now())
      RETURNING id, filename, url
    `, [courseId, filename, url])
    return rows[0]
  }
  const scheduledMedia = await insertMedia(`s6-${stamp}-${nonce}.pdf`)
  const scheduledAttachmentLesson = await lesson('S6 scheduled attachment ' + stamp, 50, {
    publishAt: new Date(Date.now() + hour).toISOString(), attachment: scheduledMedia.id,
  })

  const hiddenMediaFind = await payload.find({
    collection: 'media', user: learner, overrideAccess: false, depth: 0, limit: 10,
    where: {id: {equals: scheduledMedia.id}},
  })
  assert.equal(hiddenMediaFind.docs.length, 0)
  assert.equal(JSON.stringify(hiddenMediaFind).includes(String(scheduledMedia.filename)), false)
  assert.equal(JSON.stringify(hiddenMediaFind).includes(String(scheduledMedia.url)), false)
  await assert.rejects(
    payload.findByID({collection: 'media', id: scheduledMedia.id, user: learner, overrideAccess: false, depth: 0}),
    err => {
      const status = (err as {status?: number}).status
      return status === 403 || status === 404
    },
  )

  await payload.update({collection: 'lessons', id: scheduledAttachmentLesson.id, data: {publishAt: new Date(Date.now() - 1000).toISOString()}})
  const releasedMediaFind = await payload.find({
    collection: 'media', user: learner, overrideAccess: false, depth: 0, limit: 10,
    where: {id: {equals: scheduledMedia.id}},
  })
  assert.equal(releasedMediaFind.docs.length, 1)
  const releasedMediaById = await payload.findByID({collection: 'media', id: scheduledMedia.id, user: learner, overrideAccess: false, depth: 0})
  assert.equal(releasedMediaById.id, scheduledMedia.id)

  const sharedMedia = await insertMedia(`s6-shared-${stamp}-${nonce}.pdf`)
  await payload.update({collection: 'lessons', id: ready.id, data: {attachment: sharedMedia.id}})
  const sharedScheduled = await lesson('S6 shared scheduled ' + stamp, 60, {
    publishAt: new Date(Date.now() + hour).toISOString(), attachment: sharedMedia.id,
  })
  const sharedFind = await payload.find({
    collection: 'media', user: learner, overrideAccess: false, depth: 0, limit: 10,
    where: {id: {equals: sharedMedia.id}},
  })
  assert.equal(sharedFind.docs.length, 1)
  const sharedById = await payload.findByID({collection: 'media', id: sharedMedia.id, user: learner, overrideAccess: false, depth: 0})
  assert.equal(sharedById.id, sharedMedia.id)
  const hiddenSharedLesson = await payload.find({
    collection: 'lessons', user: learner, overrideAccess: false, depth: 0, limit: 1,
    where: {id: {equals: sharedScheduled.id}},
  })
  assert.equal(hiddenSharedLesson.docs.length, 0)

  // Finding 1 and 2: do not complete course while published lessons are still scheduled,
  // and offer the closing survey only when a new course_completed row is inserted.
  const defCourse = await payload.create({collection: 'courses', data: {
    title: 'S6 defer ' + stamp, format: 'video', state: 'draft', surveyEnabled: true, surveyClosingEnabled: true, surveyQuestions: defaultQuestions,
  }})
  const defCourseId = defCourse.id as number
  const defLesson = (title: string, position: number, extra: Record<string, unknown> = {}) =>
    payload.create({collection: 'lessons', overrideAccess: true,
      data: {course: defCourseId, title, position, state: 'published', youtubeUrl: video, ...extra}})
  const defReleased = await defLesson('S6 defer released ' + stamp, 10)
  const defScheduled = await defLesson('S6 defer scheduled ' + stamp, 20, {publishAt: new Date(Date.now() + hour).toISOString()})
  await payload.update({collection: 'courses', id: defCourseId, data: {state: 'published'}})
  const defEnrolled = await enrollStudent(db, {
    email: `s6-defer-${stamp}-${nonce}@example.invalid`, name: 'לומד דחייה S6', source: 'manual', courseIds: [defCourseId],
  })
  assert.ok(defEnrolled.studentId)
  const defActor = {id: defEnrolled.studentId, role: 'learner' as const}
  const form = await readLearnerSurvey(db, defActor.id, defCourseId)
  assert.ok(form)
  assert.equal(form.showBefore, true)
  assert.equal(await submitSurvey(db, defActor, defCourseId, 'before',
    {skip: false, version: form.versions.before, answers: [3]}), 'ok')
  assert.equal((await readLearnerSurvey(db, defActor.id, defCourseId))?.showBefore, false)

  // The one-statement snapshot sees the released lesson and the scheduled course together.
  const snapshot = await releasedLessonProgressSnapshot(db, defActor.id, [defCourseId])
  assert.deepEqual(snapshot.lessons.map(row => row.lesson_id), [Number(defReleased.id)])
  assert.equal(snapshot.lessons[0].scheduled_published, true)
  assert.equal(snapshot.scheduledCourseIds.has(defCourseId), true)
  let snapshotQueries = 0
  const countingDb = {
    query: (sql: string, values?: unknown[]) => {
      if (sql.includes('FROM lessons') && sql.includes('lesson_progress')) snapshotQueries++
      return db.query(sql, values as never[])
    },
  } as unknown as typeof db
  await learnerCourseProgress(countingDb, defActor.id, [defCourseId])
  assert.equal(snapshotQueries, 1, 'one snapshot query serves released lessons and the scheduled set')
  const beforeComplete = await writeProgress(db, defActor, defCourseId, defReleased.id as number, 'complete')
  assert.equal(beforeComplete?.status, 'completed')
  assert.equal(beforeComplete?.summary.total, 1)
  assert.equal(beforeComplete?.summary.completed, 1)
  assert.equal(beforeComplete?.summary.percent, 100)
  assert.equal(beforeComplete?.summary.complete, false)
  assert.equal(beforeComplete?.offerAfterSurvey, false)
  const defEvents = async () => (await db.query(
    "SELECT type, idempotency_key FROM domain_events WHERE user_id=$1 AND course_id=$2 ORDER BY id",
    [defActor.id, defCourseId],
  )).rows
  assert.deepEqual((await defEvents()).map(row => row.type), ['survey_before_submitted', 'lesson_completed'])
  const deferredRead = readCourseProgress(await learnerCourseProgress(db, defActor.id, [defCourseId]), defCourseId)
  assert.equal(deferredRead.total, 1)
  assert.equal(deferredRead.complete, false)

  await payload.update({collection: 'lessons', id: defScheduled.id, data: {publishAt: new Date(Date.now() - 1000).toISOString()}})
  const releasedSnapshot = await releasedLessonProgressSnapshot(db, defActor.id, [defCourseId])
  assert.deepEqual(releasedSnapshot.lessons.map(row => row.lesson_id).sort((a, b) => a - b),
    [Number(defReleased.id), Number(defScheduled.id)].sort((a, b) => a - b))
  assert.equal(releasedSnapshot.lessons.every(row => !row.scheduled_published), true)
  assert.equal(releasedSnapshot.scheduledCourseIds.size, 0)
  const afterRelease = readCourseProgress(await learnerCourseProgress(db, defActor.id, [defCourseId]), defCourseId)
  assert.equal(afterRelease.total, 2)
  assert.equal(afterRelease.complete, false)
  const finish = await writeProgress(db, defActor, defCourseId, defScheduled.id as number, 'complete')
  assert.equal(finish?.summary.complete, true)
  assert.equal(finish?.summary.total, 2)
  assert.equal(finish?.offerAfterSurvey, true)
  const courseKey = `course_completed:${defActor.id}:${defCourseId}`
  const afterEvents = await defEvents()
  assert.deepEqual(afterEvents.filter(row => row.type === 'course_completed').map(row => row.idempotency_key), [courseKey])
  assert.deepEqual(afterEvents.map(row => row.type),
    ['survey_before_submitted', 'lesson_completed', 'lesson_completed', 'course_completed'])

  // Undo and redo of the last lesson cannot re-offer the closing survey or add an event.
  const undone = await writeProgress(db, defActor, defCourseId, defScheduled.id as number, 'undo')
  assert.equal(undone?.summary.complete, false)
  const redo = await writeProgress(db, defActor, defCourseId, defScheduled.id as number, 'complete')
  assert.equal(redo?.summary.complete, true)
  assert.equal(redo?.offerAfterSurvey, false)
  const redoEvents = await defEvents()
  assert.deepEqual(redoEvents, afterEvents)
  assert.deepEqual(redoEvents.filter(row => row.type === 'course_completed').map(row => row.idempotency_key), [courseKey])

  console.log('PASS lesson publishAt: null and past are visible, future is withheld from learners/progress/media, course completion defers until scheduled lessons release, and the survey offer fires only once.')
} finally {
  await payload.destroy()
}
