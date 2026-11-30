import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLearnerSurveyComparison } from '../surveys/comparison.ts'
import { pairQuestions } from '../surveys/domain.ts'
import { masaClosingQuestions, masaOpeningQuestions } from '../surveys/masa-cycle2.ts'

const rating = (key, label = key) => ({kind: 'scale', key, label, low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false})

test('masa rating questions pair by explicit stable keys', () => {
  const paired = pairQuestions(masaOpeningQuestions, masaClosingQuestions)
  assert.equal(paired.pairs.length, 9)
  assert.deepEqual(paired.pairs.map(pair => pair.key), ['physical', 'emotional', 'calm', 'body-ease', 'breath', 'clarity', 'focus', 'vitality', 'sleep'])
  assert.deepEqual(paired.beforeOnly, [9])
  assert.equal(paired.afterOnly.length, 8)
})

test('comparison includes only paired scale questions and keeps unanswered sides as null', () => {
  const beforeQuestions = [rating('a', 'א'), {kind: 'text', label: 'פתוח', required: false}, rating('b', 'ב')]
  const afterQuestions = [rating('a', 'א'), rating('b', 'ב'), {kind: 'choice', label: 'בחירה', options: ['כן', 'לא'], required: false}]
  const comparison = buildLearnerSurveyComparison({
    beforeQuestions, afterQuestions,
    before: {questions: beforeQuestions, answers: [2, 'הערה', null]},
    after: {questions: afterQuestions, answers: [4, 7, 'כן']},
  })
  assert.deepEqual(comparison, {
    beforeMissing: false,
    pairs: [
      {key: 'a', label: 'א', min: 0, max: 10, before: 2, after: 4, beforeIndex: 0, afterIndex: 0},
      {key: 'b', label: 'ב', min: 0, max: 10, before: null, after: 7, beforeIndex: 2, afterIndex: 1},
    ],
  })
})

test('comparison returns null when closing response is missing', () => {
  assert.equal(buildLearnerSurveyComparison({
    beforeQuestions: [rating('a')], afterQuestions: [rating('a')],
    before: {questions: [rating('a')], answers: [1]},
    after: {questions: [rating('a')], answers: null},
  }), null)
})

test('comparison marks missing opening and keeps closing values', () => {
  const questions = [rating('a', 'א'), rating('b', 'ב')]
  const comparison = buildLearnerSurveyComparison({
    beforeQuestions: questions, afterQuestions: questions,
    before: null,
    after: {questions, answers: [0, 10]},
  })
  assert.equal(comparison?.beforeMissing, true)
  assert.deepEqual(comparison?.pairs.map(pair => pair.before), [null, null])
  assert.deepEqual(comparison?.pairs.map(pair => pair.after), [0, 10])
})

test('a skipped opening response is treated as missing opening', () => {
  const questions = [rating('a', 'א')]
  const comparison = buildLearnerSurveyComparison({
    beforeQuestions: questions, afterQuestions: questions,
    before: {questions, answers: null},
    after: {questions, answers: [8]},
  })
  assert.equal(comparison?.beforeMissing, true)
  assert.equal(comparison?.pairs[0].before, null)
  assert.equal(comparison?.pairs[0].after, 8)
})

const stableKeys = ['physical', 'emotional', 'calm', 'body-ease', 'breath', 'clarity', 'focus', 'vitality', 'sleep']
// Synthetic legacy snapshot: the approved wording/ranges, before keys were added.
const legacyOpeningQuestions = masaOpeningQuestions.map(question => {
  const copy = {...question}
  delete copy.key
  return copy
})
const closingScaleAnswers = masaClosingQuestions.map((question, index) => question.kind === 'scale' ? index : null)
const legacyOpeningAnswers = masaOpeningQuestions.map((question, index) => question.kind === 'scale' ? 10 - index : 'הערה')

test('a skipped response with a stale unkeyed snapshot pairs via current opening questions', () => {
  const comparison = buildLearnerSurveyComparison({
    beforeQuestions: masaOpeningQuestions, afterQuestions: masaClosingQuestions,
    before: {questions: legacyOpeningQuestions, answers: null},
    after: {questions: masaClosingQuestions, answers: closingScaleAnswers},
  })
  assert.equal(comparison?.beforeMissing, true)
  assert.equal(comparison?.pairs.length, 9)
  assert.deepEqual(comparison?.pairs.map(pair => pair.key), stableKeys)
  assert.deepEqual(comparison?.pairs.map(pair => pair.before), Array(9).fill(null))
  assert.deepEqual(comparison?.pairs.map(pair => pair.after), [0, 1, 2, 3, 4, 5, 6, 7, 8])
})

test('an answered legacy opening snapshot pairs with keyed closing questions by label fallback', () => {
  const comparison = buildLearnerSurveyComparison({
    beforeQuestions: masaOpeningQuestions, afterQuestions: masaClosingQuestions,
    before: {questions: legacyOpeningQuestions, answers: legacyOpeningAnswers},
    after: {questions: masaClosingQuestions, answers: closingScaleAnswers},
  })
  assert.equal(comparison?.beforeMissing, false)
  assert.equal(comparison?.pairs.length, 9)
  assert.deepEqual(comparison?.pairs.map(pair => pair.key), stableKeys)
  assert.deepEqual(comparison?.pairs.map(pair => pair.before), [10, 9, 8, 7, 6, 5, 4, 3, 2])
  assert.deepEqual(comparison?.pairs.map(pair => pair.after), [0, 1, 2, 3, 4, 5, 6, 7, 8])
})
