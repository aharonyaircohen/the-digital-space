import assert from 'node:assert/strict'
import test from 'node:test'
import {afterSurveyOpen, defaultQuestions, readAnswers, submissionStatus, surveyEvent, surveyGates, surveyLearner, surveyReport, validQuestions} from '../surveys/domain.ts'

const questions = [...defaultQuestions, {kind: 'text', label: 'משוב'}]
const row = (before, after) => ({name: 'לומד', email: 'learner@example.invalid', before, after})
test('survey reports separate paired improvement from all respondents and count distributions', () => {
  const report = surveyReport(questions, [row([1, 'שלום'], [3, null]), row([5, null], null), row(null, [2, null])])
  assert.deepEqual(report.before, {count: 2, rate: 2 / 3})
  assert.deepEqual(report.after, {count: 2, rate: 2 / 3})
  const [scale, text] = report.questions
  assert.deepEqual(scale.paired, {before: 1, after: 3, delta: 2})
  assert.deepEqual(scale.all, {before: 3, after: 2.5, delta: -0.5})
  assert.deepEqual(scale.beforeDistribution, [1, 0, 0, 0, 1])
  assert.deepEqual(scale.afterDistribution, [0, 1, 1, 0, 0])
  assert.equal(text.answers[0].before, 'שלום')
})
test('survey reports empty and unpaired values without substituting zero', () => {
  const empty = surveyReport(questions, [])
  assert.equal(empty.before.rate, null)
  assert.deepEqual(empty.questions[0].paired, {before: null, after: null, delta: null})
  const single = surveyReport(questions, [row([1, null], null)])
  assert.deepEqual(single.questions[0].all, {before: 1, after: null, delta: null})
})
test('required and optional before gates and completion after gate', () => {
  assert.deepEqual(surveyGates(true, false, false, false), {showBefore: true, allowSkip: false, showAfter: false})
  assert.equal(surveyGates(false, false, false, false).allowSkip, true)
  assert.deepEqual(surveyGates(false, true, true, false), {showBefore: false, allowSkip: false, showAfter: true})
  assert.equal(surveyGates(true, true, true, true).showAfter, false)
})
test('survey validates types and refuses non-learners and disabled users', () => {
  assert.ok(validQuestions(questions))
  assert.equal(validQuestions([{kind: 'scale', label: 'שאלה', low: '', high: 'הרבה'}]), false)
  assert.deepEqual(readAnswers(questions, [5, '  ']), [5, null])
  assert.equal(readAnswers(questions, [6, 'משוב']), null)
  assert.equal(readAnswers(questions, ['5', 'משוב']), null)
  assert.ok(surveyLearner({role: 'learner', disabled: false}))
  assert.equal(surveyLearner({role: 'learner', disabled: true}), false)
  assert.ok(!surveyLearner({role: 'admin'}))
  assert.ok(!surveyLearner(null))
})
test('once-ever event key is stable across retries and scoped by stage, learner and course', () => {
  const first = surveyEvent('before', 1, 2)
  assert.deepEqual(first, {type: 'survey_before_submitted', key: 'survey_before_submitted:1:2'})
  assert.deepEqual(surveyEvent('before', 1, 2), first)
  assert.equal(surveyEvent('after', 1, 2).key, 'survey_after_submitted:1:2')
  assert.notEqual(surveyEvent('before', 2, 2).key, first.key)
  assert.notEqual(surveyEvent('before', 1, 3).key, first.key)
})

test('survey stage replays are acknowledged and cannot change a resolved submission', () => {
  const state = {beforeResolved: true, afterSubmitted: false, ...surveyGates(true, true, true, false)}
  assert.equal(submissionStatus(state, 'before', false), 'replay')
  assert.equal(submissionStatus(state, 'after', false), 'new')
  assert.equal(submissionStatus(state, 'after', true), 'forbidden')
  assert.equal(submissionStatus({...state, afterSubmitted: true, showAfter: false}, 'after', false), 'replay')
})

test('the after survey opens on completion or from the course opening date', () => {
  const opens = new Date('2026-12-14T10:00:00Z')
  assert.equal(afterSurveyOpen(true, null), true)
  assert.equal(afterSurveyOpen(false, null), false)
  assert.equal(afterSurveyOpen(false, opens, new Date('2026-12-14T09:59:59Z')), false)
  assert.equal(afterSurveyOpen(false, opens, new Date('2026-12-14T10:00:00Z')), true)
  assert.equal(afterSurveyOpen(false, opens.toISOString(), new Date('2026-12-15T00:00:00Z')), true)
  assert.equal(afterSurveyOpen(false, 'not a date', new Date('2026-12-15T00:00:00Z')), false)
  assert.equal(afterSurveyOpen(true, opens, new Date('2026-12-01T00:00:00Z')), true)
})
