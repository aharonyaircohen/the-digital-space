import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { writeProgress } from '../progress/postgres'
import { enrollStudent } from '../students/postgres'
import { defaultQuestions, type Stage } from '../surveys/domain'
import { readableLessonCourses, readLearnerSurvey, readSurveyReport, submitSurvey } from '../surveys/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
try {
  const course = await payload.create({collection: 'courses', data: {
    title: 'Survey proof', format: 'video', state: 'draft', surveyEnabled: true,
  }})
  assert.equal(course.surveyRequired, true)
  const lesson = await payload.create({collection: 'lessons', data: {
    course: course.id, title: 'Survey lesson', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  const learner = async (email: string, enrolled: boolean) => ({
    id: (await enrollStudent(db, {email: email + '@example.invalid', name: email, source: 'manual',
      courseIds: enrolled ? [course.id] : []})).studentId!, role: 'learner',
  })
  const actor = await learner('survey-enrolled', true)
  const optional = await learner('survey-skippable', true)
  const outsider = await learner('survey-unenrolled', false)
  const form = (await readLearnerSurvey(db, actor.id, course.id))!
  const submit = (stage: Stage, answers: unknown, skip = false) =>
    submitSurvey(db, actor, course.id, stage, {answers, skip, version: form.version})
  const progress = (action: 'view' | 'complete' | 'undo') => writeProgress(db, actor, course.id, lesson.id, action)
  assert.equal(await submit('before', [2]), 'forbidden')
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  assert.equal(await submitSurvey(db, outsider, course.id, 'before', {...form, skip: false, answers: [2]}), 'forbidden')
  assert.equal(await submitSurvey(db, {...actor, role: 'admin'}, course.id, 'before', {...form, skip: false, answers: [2]}), 'forbidden')
  assert.equal(await submitSurvey(db, actor, course.id, 'before', {skip: false, version: 'old', answers: [2]}), 'stale')
  assert.equal(await submit('before', [10]), 'invalid')
  assert.equal(await submit('before', null, true), 'forbidden')
  assert.equal(await submit('after', [4]), 'forbidden')
  assert.equal(await progress('view'), null)
  assert.deepEqual(await readableLessonCourses(db, actor.id), [])
  assert.deepEqual(await Promise.all(Array.from({length: 4}, () => submit('before', [2]))), Array(4).fill('ok'))
  assert.equal(await submit('before', [5]), 'ok')
  assert.deepEqual(await readableLessonCourses(db, actor.id), [course.id])
  await assert.rejects(payload.update({collection: 'courses', id: course.id,
    data: {surveyQuestions: [{...defaultQuestions[0], label: 'Different label'}]}}), /לא ניתן לכבות/)
  await assert.rejects(payload.update({collection: 'courses', id: course.id, data: {surveyEnabled: false}}), /לא ניתן לכבות/)
  await payload.update({collection: 'courses', id: course.id, data: {surveyRequired: false}})
  assert.equal(await submitSurvey(db, optional, course.id, 'before', {skip: true, answers: null, version: null}), 'ok')
  assert.equal(await submitSurvey(db, optional, course.id, 'before', {skip: true, answers: null, version: null}), 'ok')
  assert.equal((await readLearnerSurvey(db, optional.id, course.id))?.showBefore, false)
  assert.equal((await progress('complete'))?.offerAfterSurvey, true)
  await progress('undo')
  assert.equal((await readLearnerSurvey(db, actor.id, course.id))?.showAfter, true)
  assert.deepEqual(await Promise.all(Array.from({length: 4}, () => submit('after', [4]))), Array(4).fill('ok'))
  assert.equal((await readLearnerSurvey(db, actor.id, course.id))?.showAfter, false)
  await progress('complete')
  const report = await readSurveyReport(db, course.id)
  assert.deepEqual(report?.rows.map(({before, after}) => [before, after]), [[[2], [4]], [null, null]])
  const {rows: events} = await db.query("SELECT idempotency_key, payload FROM domain_events WHERE course_id=$1 AND type IN ('survey_before_submitted','survey_after_submitted') ORDER BY id", [course.id])
  assert.deepEqual(events, [
    {idempotency_key: `survey_before_submitted:${actor.id}:${course.id}`, payload: {}},
    {idempotency_key: `survey_after_submitted:${actor.id}:${course.id}`, payload: {}},
  ])
  await payload.update({collection: 'users', id: actor.id, data: {disabled: true}})
  assert.equal(await submit('after', [4]), 'forbidden')
  console.log('PASS PostgreSQL survey gating, immutable question set, concurrent submissions, access, reports and once-ever outbox keys.')
} finally {
  await payload.destroy()
}
