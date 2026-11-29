import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {getPayload} from 'payload'
import config from '../payload.config'
import {learnerCourseProgress, readCourseProgress, writeProgress} from '../progress/postgres'
import {enrollStudent} from '../students/postgres'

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

  console.log('PASS lesson publishAt: null and past are visible, future is withheld from learners and progress, then appears after release.')
} finally {
  await payload.destroy()
}
