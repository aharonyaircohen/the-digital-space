import assert from 'node:assert/strict'
import test from 'node:test'
import { freezeSurvey, acceptAnswer, summarizeSurvey } from '../collections/survey-pilot.ts'

const spec = { versionId: 1, courseId: 2, cohortId: 3, question: 'בהירות השיעור',
  eligibleEnrollmentIds: [10, 11] }
const open = { before: true, after: true }
const enrollment = { id: 10, courseId: 2, cohortId: 3, active: true }

test('the published definition owns a frozen denominator and question', () => {
  const source = structuredClone(spec)
  const frozen = freezeSurvey(source)
  source.question = 'new'
  source.eligibleEnrollmentIds.push(12)
  assert.equal(frozen.question, spec.question)
  assert.deepEqual(frozen.eligibleEnrollmentIds, [10, 11])
  assert.throws(() => freezeSurvey({ ...spec, eligibleEnrollmentIds: [10, 10] }), /Invalid/)
})

test('only an open valid phase and eligible enrollment accepts one answer', () => {
  const survey = freezeSurvey(spec)
  const accepted = acceptAnswer(survey, open, [], enrollment, { phase: 'before', score: 2 })
  assert.equal(accepted.ok, true)
  assert.deepEqual(acceptAnswer(survey, open, [accepted.answer], enrollment, { phase: 'before', score: 5 }), {ok:false, reason:'duplicate'})
  assert.equal(acceptAnswer(survey, open, [accepted.answer], enrollment, { phase: 'after', score: 4 }).ok, true)
  for (const signed of [{...enrollment, active:false}, {...enrollment, id:12}, {...enrollment, courseId:4}, {...enrollment, cohortId:4}]) {
    assert.deepEqual(acceptAnswer(survey, open, [], signed, { phase: 'before', score: 2 }), {ok:false, reason:'unavailable'})
  }
  assert.deepEqual(acceptAnswer(survey, {before:true,after:false}, [], enrollment, { phase: 'after', score: 2 }), {ok:false, reason:'unavailable'})
  for (const input of [{phase:'middle',score:2},{phase:'after',score:1.5},{phase:'after',score:'2'}, {phase:'before',score:6}]) {
    assert.deepEqual(acceptAnswer(survey, open, [], enrollment, input), {ok:false, reason:'invalid'})
  }
})

test('all responses and matched pairs are separated on a frozen basis', () => {
  const survey = freezeSurvey(spec)
  const rows = [{enrollmentId:10,phase:'before',score:2},{enrollmentId:10,phase:'after',score:4},{enrollmentId:11,phase:'before',score:4}]
    .map(row => ({ versionId: survey.versionId, cohortId: survey.cohortId, ...row }))
  assert.deepEqual(summarizeSurvey(survey, rows), {
    before:{answered:2,eligible:2,average:3},after:{answered:1,eligible:2,average:4},
    paired:{count:1,beforeAverage:2,afterAverage:4},
  })
  assert.deepEqual(summarizeSurvey(survey, rows.slice(2)).paired, {count:0,beforeAverage:null,afterAverage:null})
  assert.throws(() => summarizeSurvey(survey, [...rows, rows[0]]), /Duplicate/)
  assert.throws(() => summarizeSurvey(survey, [{...rows[0], versionId: 99}]), /Out-of-basis/)
  assert.throws(() => summarizeSurvey(survey, [{...rows[0], enrollmentId:12}]), /Out-of-basis/)
})
