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
  const events = async () => (await db.query('SELECT id, type, idempotency_key, attempts, last_error, processed_at, payload FROM domain_events WHERE user_id=$1 ORDER BY id', [actor.id])).rows
  const initialEvents = await events()
  const courseKey = `course_completed:${actor.id}:${course.id}`
  assert.deepEqual(initialEvents.map(row => row.type), ['lesson_completed', 'lesson_completed', 'course_completed'])
  assert.deepEqual(new Set(initialEvents.map(row => row.idempotency_key)), new Set([
    `lesson_completed:${actor.id}:${first.id}`, `lesson_completed:${actor.id}:${second.id}`, courseKey,
  ]))
  assert.ok(initialEvents.every(row => row.processed_at === null && row.attempts === 0 && row.last_error === null))
  const columns = await db.query(`SELECT column_name,data_type,is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name='domain_events' AND column_name IN ('user_id','course_id','attempts','last_error','idempotency_key')`)
  assert.deepEqual(Object.fromEntries(columns.rows.map(row => [row.column_name, [row.data_type, row.is_nullable]])), {
    user_id: ['integer', 'YES'], course_id: ['integer', 'YES'], attempts: ['integer', 'NO'],
    last_error: ['text', 'YES'], idempotency_key: ['character varying', 'NO'],
  })
  await assert.rejects(db.query(`INSERT INTO domain_events(type,idempotency_key,payload)
    VALUES('course_completed','invalid-null-reference','{}')`), {code:'23514'})
  const {rows: pendingIndexes} = await db.query("SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='domain_events_processed_at_idx'")
  assert.match(pendingIndexes[0].indexdef, /\(processed_at\) WHERE \(processed_at IS NULL\)/)
  await db.query('UPDATE domain_events SET processed_at=now(), attempts=1 WHERE user_id=$1', [actor.id])
  const processed = await events()
  const rows = await db.query('SELECT lesson_id, first_viewed_at, last_viewed_at, completed_at FROM lesson_progress WHERE user_id=$1', [actor.id])
  assert.equal(rows.rowCount, 2)
  assert.ok(rows.rows.every(row => row.first_viewed_at && row.last_viewed_at && row.completed_at))
  assert.equal((await run(first.id, 'undo'))?.summary.percent, 50)
  await run(first.id, 'undo')
  assert.equal((await events()).length, 3)
  assert.ok((await run(first.id, 'complete'))?.summary.complete)
  assert.deepEqual(await events(), processed)

  await payload.update({collection: 'lessons', id: hidden.id, data: {state: 'published'}})
  assert.equal(readCourseProgress(await learnerCourseProgress(db, actor.id, [course.id]), course.id).percent, 66)
  const newCompletions = await Promise.all([run(hidden.id, 'complete'), run(hidden.id, 'complete')])
  assert.ok(newCompletions.every(result => result?.summary.complete))
  const expandedEvents = await events()
  assert.deepEqual(expandedEvents.slice(0, 3), processed)
  assert.deepEqual(expandedEvents.slice(3).map(row => row.idempotency_key), [`lesson_completed:${actor.id}:${hidden.id}`])

  await payload.update({collection: 'users', id: actor.id, data: {disabled: true}})
  assert.equal(await run(first.id, 'undo'), null)
  const retainedProgress = (await db.query('SELECT * FROM lesson_progress WHERE lesson_id=$1', [second.id])).rows
  const retainedEvents = await events()
  await assert.rejects(payload.delete({collection: 'lessons', id: second.id}), /Retained content/)
  await assert.rejects(db.query('DELETE FROM lessons WHERE id=$1', [second.id]), /Retained content/)
  const admin = (await payload.find({collection:'users',where:{and:[{role:{equals:'admin'}},{disabled:{not_equals:true}}]},limit:1})).docs[0]
  assert.ok(admin)
  const archived = await payload.update({collection: 'lessons', id: second.id, user:admin, overrideAccess:false, data: {archivedAt:new Date().toISOString()}})
  assert.equal(archived.state,'draft')
  assert.deepEqual((await db.query('SELECT * FROM lesson_progress WHERE lesson_id=$1', [second.id])).rows, retainedProgress)
  assert.deepEqual(await events(), retainedEvents)
  assert.ok((await payload.findByID({collection:'lessons',id:second.id})).archivedAt)
  console.log('PASS PostgreSQL progress access, concurrent completion, once-ever events across undo/new publishing, delete denial and lossless lesson archive.')
} finally {
  await payload.destroy()
}
