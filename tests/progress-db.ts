import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { learnerCourseProgress, readCourseProgress, writeProgress } from '../progress/postgres'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
try {
  const course = await payload.create({collection: 'courses', data: {title: 'Progress proof', format: 'video', state: 'draft'}})
  const other = await payload.create({collection: 'courses', data: {title: 'Other progress course', format: 'video', state: 'draft'}})
  const lesson = (courseId: number, position: number, state: 'published' | 'draft' = 'published') =>
    payload.create({collection: 'lessons', data: {course: courseId, title: 'Lesson ' + position, position, state, youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  const first = await lesson(course.id, 1)
  const second = await lesson(course.id, 2)
  const hidden = await lesson(course.id, 3, 'draft')
  const otherLesson = await lesson(other.id, 1)
  const learner = await enrollStudent(db, {email: 'progress-enrolled@example.invalid', name: 'Progress learner', source: 'manual', courseIds: [course.id, other.id]})
  const noGrant = await enrollStudent(db, {email: 'progress-unenrolled@example.invalid', name: 'No grant', source: 'manual', courseIds: []})
  const actor = {id: learner.studentId!, role: 'learner'}
  const run = (lessonId: number, action: 'view' | 'complete' | 'undo') => writeProgress(db, actor, course.id, lessonId, action)
  assert.equal(await run(first.id, 'view'), null)
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  assert.equal(await writeProgress(db, {id: noGrant.studentId!, role: 'learner'}, course.id, first.id, 'complete'), null)
  assert.equal(await writeProgress(db, {...actor, role: 'admin'}, course.id, first.id, 'complete'), null)
  assert.equal(await run(hidden.id, 'complete'), null)
  assert.equal(await run(otherLesson.id, 'complete'), null)
  const initial = await run(first.id, 'view')
  assert.equal(initial?.status, 'in_progress')
  assert.equal(initial?.summary.resumeLessonId, first.id)

  const parallel = await Promise.all([run(first.id, 'complete'), run(second.id, 'complete'), run(first.id, 'complete'), run(second.id, 'complete')])
  assert.ok(parallel.every(result => result?.status === 'completed'))
  const completed = readCourseProgress(await learnerCourseProgress(db, actor.id, [course.id]), course.id)
  assert.equal(completed.percent, 100)
  assert.equal(completed.total, 2)
  assert.equal(completed.resumeLessonId, null)
  const events = async () => (await db.query('SELECT type, processed_at, payload FROM domain_events WHERE user_id=$1 ORDER BY id', [actor.id])).rows
  assert.deepEqual((await events()).map(row => row.type), ['lesson_completed', 'lesson_completed', 'course_completed'])
  assert.ok((await events()).every(row => row.processed_at === null))
  const rows = await db.query('SELECT lesson_id, first_viewed_at, last_viewed_at, completed_at FROM lesson_progress WHERE user_id=$1', [actor.id])
  assert.equal(rows.rowCount, 2)
  assert.ok(rows.rows.every(row => row.first_viewed_at && row.last_viewed_at && row.completed_at))
  assert.equal((await run(first.id, 'undo'))?.summary.percent, 50)
  await run(first.id, 'undo')
  assert.equal((await events()).length, 3)
  await run(first.id, 'complete')
  assert.deepEqual((await events()).slice(3).map(row => row.type), ['lesson_completed', 'course_completed'])

  await payload.update({collection: 'users', id: actor.id, data: {disabled: true}})
  assert.equal(await run(first.id, 'undo'), null)
  await payload.delete({collection: 'lessons', id: second.id})
  assert.equal((await db.query('SELECT 1 FROM lesson_progress WHERE lesson_id=$1', [second.id])).rowCount, 0)
  console.log('PASS PostgreSQL progress access, concurrent completion, transactional events, undo and cascade cleanup.')
} finally {
  await payload.destroy()
}
