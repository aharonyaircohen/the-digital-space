import assert from 'node:assert/strict'
import test from 'node:test'
import {closingSurveyHeld, isDailyEmailKey, missingRecordingLink} from '../emails/held.ts'

test('daily key predicate accepts only day-N with a positive integer', () => {
  for (const key of ['day-1', 'day-7', 'day-10', 'day-999']) assert.equal(isDailyEmailKey(key), true, key)
  for (const key of ['day-0', 'day-01', 'day-1-reminder', 'day-', 'day-x', 'reminder-1', 'closing-survey', '', null, undefined]) {
    assert.equal(isDailyEmailKey(key), false, String(key))
  }
})

test('a day-N email has a missing recording link until requiresLessonId is set', () => {
  assert.equal(missingRecordingLink({key: 'day-1'}), true)
  assert.equal(missingRecordingLink({key: 'day-7', requiresLessonId: null}), true)
  assert.equal(missingRecordingLink({key: 'day-3', requiresLessonId: 42}), false)
  // Non-day keys are not part of this hold, even without a linked lesson.
  assert.equal(missingRecordingLink({key: 'welcome'}), false)
  assert.equal(missingRecordingLink({key: 'closing-survey'}), false)
})

test('the closing survey is held unless the course toggle is explicitly true', () => {
  for (const value of [false, null, undefined]) assert.equal(closingSurveyHeld({key: 'closing-survey'}, value), true, String(value))
  assert.equal(closingSurveyHeld({key: 'closing-survey'}, true), false)
  // Toggle state never holds any other email.
  assert.equal(closingSurveyHeld({key: 'opening-survey'}, false), false)
  assert.equal(closingSurveyHeld({key: 'day-1'}, undefined), false)
})
