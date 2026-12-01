import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {getPayload} from 'payload'
import config from '../payload.config'
import {
  learnerCourseProgress, lessonPlaybackSeconds, readCourseProgress, releasedLessonProgressSnapshot,
  writePlaybackPosition, writeProgress,
} from '../progress/postgres'
import {enrollStudent} from '../students/postgres'
import {defaultQuestions} from '../surveys/domain'
import {readLearnerSurvey, submitSurvey} from '../surveys/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const nonce = randomBytes(3).toString('hex')
const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const capturedBase = Date.now() - 60 * 60 * 1000
const captured = (offset: number) => capturedBase + offset

// What the database currently holds for each learner/lesson, across assertPosition calls.
const storedCapturedAt = new Map<string, string | null>()

async function assertPosition(
  actor: Parameters<typeof writePlaybackPosition>[1],
  courseId: number, lessonId: number, seconds: number, capturedAt: number, expected: number | null,
) {
  const before = Date.now()
  const result = await writePlaybackPosition(db, actor, courseId, lessonId, seconds, capturedAt)
  assert.ok(result)
  assert.ok(Number.isSafeInteger(result.serverNow) && result.serverNow >= before && result.serverNow <= Date.now())
  assert.ok(result.persistedCapturedAt === null || typeof result.persistedCapturedAt === 'string')
  const key = `${actor.id}:${courseId}:${lessonId}`
  const previousIso = storedCapturedAt.get(key) ?? null
  // Only an applied write stores the submitted capture; stale/rejected writes
  // return whatever was already stored (null when nothing has been stored yet).
  const applied = expected === seconds
  const expectedPersistedIso = applied ? new Date(capturedAt).toISOString() : previousIso
  assert.equal(result.persistedCapturedAt, expectedPersistedIso,
    `persistedCapturedAt must equal the submitted capture timestamp for applied writes, or the previously stored timestamp (or null) for stale/rejected writes`)
  assert.deepEqual(result, {lastPositionSeconds: expected, persistedCapturedAt: expectedPersistedIso, serverNow: result.serverNow})
  storedCapturedAt.set(key, expectedPersistedIso)
}

try {
  const course = await payload.create({collection: 'courses', data: {title: 'Playback proof ' + stamp, format: 'video', state: 'draft'}})
  const other = await payload.create({collection: 'courses', data: {title: 'Playback other ' + stamp, format: 'video', state: 'draft'}})
  const lesson = (courseId: number, position: number, state: 'published' | 'draft' = 'published') =>
    payload.create({collection: 'lessons', data: {
      course: courseId, title: 'Playback lesson ' + position, position, state, youtubeUrl: video,
    }})
  const first = await lesson(course.id, 1)
  const second = await lesson(course.id, 2)
  const hidden = await lesson(course.id, 3, 'draft')
  const ordering = await lesson(course.id, 4)
  const future = await lesson(course.id, 5)
  const emptyVideo = await lesson(course.id, 6)
  const invalidVideo = await lesson(course.id, 7)
  const otherLesson = await lesson(other.id, 1)

  const enrolled = await enrollStudent(db, {
    email: `playback-enrolled-${stamp}-${nonce}@example.invalid`,
    name: 'Playback learner', source: 'manual', courseIds: [course.id, other.id],
  })
  const peer = await enrollStudent(db, {
    email: `playback-peer-${stamp}-${nonce}@example.invalid`,
    name: 'Playback peer', source: 'manual', courseIds: [course.id],
  })
  const noGrant = await enrollStudent(db, {
    email: `playback-unenrolled-${stamp}-${nonce}@example.invalid`,
    name: 'Playback unenrolled', source: 'manual', courseIds: [],
  })
  assert.ok(enrolled.studentId && peer.studentId && noGrant.studentId)
  const actor = {id: enrolled.studentId!, role: 'learner' as const}
  const peerActor = {id: peer.studentId!, role: 'learner' as const}

  const columns = await db.query(`SELECT column_name, data_type, is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name='lesson_progress'
      AND column_name IN ('last_position_seconds','last_position_captured_at') ORDER BY column_name`)
  assert.deepEqual(columns.rows, [
    {column_name: 'last_position_captured_at', data_type: 'timestamp with time zone', is_nullable: 'YES'},
    {column_name: 'last_position_seconds', data_type: 'integer', is_nullable: 'YES'},
  ])

  const row = async (userId: number, lessonId: number) => (await db.query(
    'SELECT status, last_position_seconds, last_position_captured_at, last_viewed_at, completed_at FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2',
    [userId, lessonId],
  )).rows[0]
  const events = async (userId: number) => (await db.query(
    'SELECT count(*)::int AS total FROM domain_events WHERE user_id=$1', [userId],
  )).rows[0].total as number
  const assertDenied = async (learner: typeof actor, requestedCourseId: number, lessonId: number) => {
    const progressRows = async () => (await db.query(
      'SELECT * FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2', [learner.id, lessonId],
    )).rows
    const before = await progressRows()
    assert.equal(await writePlaybackPosition(db, learner, requestedCourseId, lessonId, 120, captured(8000)), null)
    assert.deepEqual(await progressRows(), before, 'denial must neither insert nor change any progress column')
  }

  // The course is still a draft, so even the enrolled learner cannot save.
  await assertDenied(actor, course.id, first.id)
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  await payload.update({collection: 'courses', id: other.id, data: {state: 'published'}})
  // Synthetic legacy/editor data: bypass validation to exercise the write boundary.
  await db.query("UPDATE lessons SET publish_at=now() + interval '1 day' WHERE id=$1", [future.id])
  await db.query("UPDATE lessons SET youtube_url='' WHERE id=$1", [emptyVideo.id])
  await db.query("UPDATE lessons SET youtube_url='https://example.invalid/watch?v=invalid' WHERE id=$1", [invalidVideo.id])

  await assertDenied({id: noGrant.studentId!, role: 'learner'}, course.id, first.id)
  assert.equal(await writePlaybackPosition(db, {...actor, role: 'admin'}, course.id, first.id, 120, captured(0)), null)
  for (const deniedLesson of [hidden, future, emptyVideo, invalidVideo, otherLesson]) {
    assert.equal(await row(actor.id, deniedLesson.id), undefined)
    await assertDenied(actor, course.id, deniedLesson.id)
    assert.equal(await row(actor.id, deniedLesson.id), undefined)
  }
  for (const invalid of [-1, 1.5, 43_201, Number.NaN]) {
    assert.equal(await writePlaybackPosition(db, actor, course.id, first.id, invalid, captured(0)), null)
  }
  for (const invalidCaptured of ['not-a-time', '', Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
    assert.equal(await writePlaybackPosition(db, actor, course.id, first.id, 120, invalidCaptured), null)
  }

  const beforeEvents = await events(actor.id)
  await assertPosition(actor, course.id, first.id, 125, captured(1000), 125)
  const opened = await row(actor.id, first.id)
  assert.equal(opened.status, 'in_progress')
  assert.equal(opened.last_position_seconds, 125)
  assert.equal(opened.last_position_captured_at.toISOString(), new Date(captured(1000)).toISOString())
  assert.ok(opened.last_viewed_at)
  assert.equal(opened.completed_at, null)
  assert.equal(await events(actor.id), beforeEvents, 'a position write does not insert a domain event')
  await assertDenied(actor, other.id, first.id)

  const firstSnapshot = await releasedLessonProgressSnapshot(db, actor.id, [course.id])
  assert.equal(lessonPlaybackSeconds(firstSnapshot.lessons).get(first.id), 125)
  assert.equal(lessonPlaybackSeconds(firstSnapshot.lessons).has(second.id), false)
  assert.equal(readCourseProgress(await learnerCourseProgress(db, actor.id, [course.id]), course.id).resumeLessonId, first.id)
  await assertPosition(actor, course.id, second.id, 40, captured(2000), 40)
  const withSecond = await releasedLessonProgressSnapshot(db, actor.id, [course.id])
  assert.equal(lessonPlaybackSeconds(withSecond.lessons).get(first.id), 125)
  assert.equal(lessonPlaybackSeconds(withSecond.lessons).get(second.id), 40)

  // Capture time, not arrival order or position, decides which write wins.
  await writeProgress(db, actor, course.id, ordering.id, 'view')
  const orderingEmpty = await row(actor.id, ordering.id)
  assert.equal(orderingEmpty.last_position_seconds, null)
  assert.equal(orderingEmpty.last_position_captured_at, null)
  // A first position write onto a NULL captured_at applies.
  await assertPosition(actor, course.id, ordering.id, 90, captured(1000), 90)
  assert.equal((await row(actor.id, ordering.id)).last_position_captured_at.toISOString(), new Date(captured(1000)).toISOString())
  // A newer capture with a smaller position wins: an intentional backward seek still saves.
  await assertPosition(actor, course.id, ordering.id, 30, captured(2000), 30)
  assert.equal((await row(actor.id, ordering.id)).last_position_seconds, 30)
  // An older capture arriving later must not overwrite the newer one.
  await assertPosition(actor, course.id, ordering.id, 80, captured(1500), 30)
  const afterStale = await row(actor.id, ordering.id)
  assert.equal(afterStale.last_position_seconds, 30)
  assert.equal(afterStale.last_position_captured_at.toISOString(), new Date(captured(2000)).toISOString())
  // Another later backward seek is stored.
  await assertPosition(actor, course.id, ordering.id, 10, captured(3000), 10)
  assert.equal((await row(actor.id, ordering.id)).last_position_seconds, 10)

  // With slight clock skew, a newer flush can arrive before an older throttled save.
  const skewed = Date.now() + 20_000
  await assertPosition(actor, course.id, ordering.id, 70, skewed, 70)
  await assertPosition(actor, course.id, ordering.id, 60, skewed - 1_000, 70)
  assert.equal((await row(actor.id, ordering.id)).last_position_captured_at.getTime(), skewed)

  // Reversed arrivals from a far-ahead clock must not overwrite an existing position.
  const farFuture = Date.now() + 24 * 60 * 60 * 1000
  await assertPosition(actor, course.id, first.id, 220, farFuture + 1_000, 125)
  await assertPosition(actor, course.id, first.id, 210, farFuture, 125)
  assert.equal((await row(actor.id, first.id)).last_position_captured_at.getTime(), captured(1000))

  // Rejection on a fresh lesson must not create a progress row or poison a later normal save.
  await assertPosition(peerActor, course.id, second.id, 70, farFuture, null)
  assert.equal(await row(peerActor.id, second.id), undefined)
  await assertPosition(peerActor, course.id, second.id, 40, Date.now(), 40)
  assert.equal((await row(peerActor.id, second.id)).last_position_seconds, 40)

  // A second learner's position is stored separately and is not visible through the first learner's reads.
  await assertPosition(peerActor, course.id, first.id, 300, captured(3000), 300)
  const firstAgain = await releasedLessonProgressSnapshot(db, actor.id, [course.id])
  const peerSnapshot = await releasedLessonProgressSnapshot(db, peerActor.id, [course.id])
  assert.equal(lessonPlaybackSeconds(firstAgain.lessons).get(first.id), 125)
  assert.equal(lessonPlaybackSeconds(peerSnapshot.lessons).get(first.id), 300)

  // View, complete and undo keep the saved position and capture time.
  const firstCapturedAt = new Date(captured(1000)).toISOString()
  await writeProgress(db, actor, course.id, first.id, 'view')
  assert.equal((await row(actor.id, first.id)).last_position_seconds, 125)
  assert.equal((await row(actor.id, first.id)).last_position_captured_at.toISOString(), firstCapturedAt)
  await writeProgress(db, actor, course.id, first.id, 'complete')
  assert.equal((await row(actor.id, first.id)).last_position_seconds, 125)
  assert.equal((await row(actor.id, first.id)).last_position_captured_at.toISOString(), firstCapturedAt)

  // A position write after completion changes neither status nor completedAt and adds no event.
  const completed = await row(actor.id, first.id)
  const afterCompletionEvents = await events(actor.id)
  await assertPosition(actor, course.id, first.id, 200, captured(5000), 200)
  const repositioned = await row(actor.id, first.id)
  assert.equal(repositioned.status, 'completed')
  assert.equal(repositioned.last_position_seconds, 200)
  assert.equal(repositioned.last_position_captured_at.toISOString(), new Date(captured(5000)).toISOString())
  assert.equal(repositioned.completed_at.toISOString(), completed.completed_at.toISOString())
  assert.equal(await events(actor.id), afterCompletionEvents)

  await writeProgress(db, actor, course.id, first.id, 'undo')
  assert.equal((await row(actor.id, first.id)).last_position_seconds, 200)
  assert.equal((await row(actor.id, first.id)).last_position_captured_at.toISOString(), new Date(captured(5000)).toISOString())

  // A pending opening survey blocks the write until it is submitted.
  const surveyCourse = await payload.create({collection: 'courses', data: {
    title: 'Playback survey ' + stamp, format: 'video', state: 'draft', surveyEnabled: true, surveyQuestions: defaultQuestions,
  }})
  const surveyLesson = await lesson(surveyCourse.id, 1)
  await payload.update({collection: 'courses', id: surveyCourse.id, data: {state: 'published'}})
  const surveyLearner = await enrollStudent(db, {
    email: `playback-survey-${stamp}-${nonce}@example.invalid`,
    name: 'Playback survey learner', source: 'manual', courseIds: [surveyCourse.id],
  })
  assert.ok(surveyLearner.studentId)
  const surveyActor = {id: surveyLearner.studentId!, role: 'learner' as const}
  const form = await readLearnerSurvey(db, surveyActor.id, surveyCourse.id)
  assert.ok(form)
  assert.equal(form.showBefore, true)
  assert.equal(await writePlaybackPosition(db, surveyActor, surveyCourse.id, surveyLesson.id, 30, captured(6000)), null)
  assert.equal(await submitSurvey(db, surveyActor, surveyCourse.id, 'before',
    {skip: false, version: form.versions.before, answers: [3]}), 'ok')
  assert.equal((await readLearnerSurvey(db, surveyActor.id, surveyCourse.id))?.showBefore, false)
  await assertPosition(surveyActor, surveyCourse.id, surveyLesson.id, 30, captured(6000), 30)

  // Revocation blocks both new rows and changes to previously saved positions.
  await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2', [peerActor.id, course.id])
  await assertDenied(peerActor, course.id, ordering.id)
  await assertDenied(peerActor, course.id, first.id)
  const revokedSnapshot = await releasedLessonProgressSnapshot(db, peerActor.id, [course.id])
  assert.equal(lessonPlaybackSeconds(revokedSnapshot.lessons).size, 0)
  const unenrolledSnapshot = await releasedLessonProgressSnapshot(db, noGrant.studentId!, [course.id])
  assert.equal(lessonPlaybackSeconds(unenrolledSnapshot.lessons).size, 0)

  // A saved position becomes inaccessible if its lesson is scheduled or drafted.
  await db.query("UPDATE lessons SET publish_at=now() + interval '1 day' WHERE id=$1", [second.id])
  await db.query("UPDATE lessons SET state='draft' WHERE id=$1", [ordering.id])
  await assertDenied(actor, course.id, second.id)
  await assertDenied(actor, course.id, ordering.id)
  const unreleasedSnapshot = await releasedLessonProgressSnapshot(db, actor.id, [course.id])
  const releasedPositions = lessonPlaybackSeconds(unreleasedSnapshot.lessons)
  assert.equal(releasedPositions.has(second.id), false)
  assert.equal(releasedPositions.has(ordering.id), false)
  assert.equal(releasedPositions.get(first.id), 200)

  // Even a valid video URL is ineligible when the course is not a video course.
  await db.query("UPDATE courses SET format='document' WHERE id=$1", [other.id])
  await assertDenied(actor, other.id, otherLesson.id)
  assert.equal(await row(actor.id, otherLesson.id), undefined)

  await payload.update({collection: 'users', id: actor.id, data: {disabled: true}})
  await assertDenied(actor, course.id, first.id)

  console.log('PASS playback position: nullable columns, capture-time ordering, learner-scoped writes, unchanged access gates, preserved completion and no events.')
} finally {
  await payload.destroy()
}
