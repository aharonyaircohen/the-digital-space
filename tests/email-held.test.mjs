import assert from 'node:assert/strict'
import test from 'node:test'
import {closingSurveyHeld, isDailyEmailKey, missingRecordingLink} from '../emails/held.ts'
import {workEmails} from '../emails/worker.ts'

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

// The worker's per-template hold runs before any enrollment or send query. The SQL eligibility
// gate in the claim also filters a held closing survey, so only a fake pool that records the
// worker's own queries proves the early `continue` in workEmails.
const hour = 3_600_000
const heldNow = new Date('2026-12-13T12:00:00.000Z')
const heldConfig = {enabled: true, serverURL: 'https://example.invalid', linkSecret: 'synthetic-secret-0123456789', allowlist: null, provider: 'log', allowedTypes: ['enrollment-confirmation'], enrollmentCutoff: new Date(0)}
const closingSurveyTemplate = surveyClosingEnabled => ({
  id: 41, course_id: 7, key: 'closing-survey', trigger: 'scheduled',
  send_at: new Date(heldNow.getTime() - hour), send_until: new Date(heldNow.getTime() + hour), not_before: null,
  subject: 'סגירת המעגל', body: 'שלום {{firstName}}, אפשר לסגור את המעגל בכמה שאלות.', cta_label: 'לשאלון',
  cta_url: '{{courseUrl}}', course_title: 'קורס סינתטי', requires_lesson_id: null, survey_closing_enabled: surveyClosingEnabled,
})

function closingSurveyRun(surveyClosingEnabled) {
  const queries = []
  const sent = []
  const pool = {
    async query(text) {
      const sql = String(text)
      queries.push(sql)
      if (sql.includes('FROM course_emails t JOIN courses c')) return {rows: [closingSurveyTemplate(surveyClosingEnabled)]}
      return {rows: []}
    },
  }
  const provider = {name: 'fake', dryRun: false, async send(email) { sent.push(email); return {ok: true, messageId: 'synthetic'} }}
  return {pool, provider, queries, sent}
}

test('closing surveys remain blocked before the enrollment query even when the course toggle is on', async () => {
  const held = closingSurveyRun(false)
  const summary = await workEmails(held.pool, heldConfig, held.provider, heldNow)
  assert.deepEqual(held.sent, [], 'closing survey disabled must hold')
  assert.equal(summary.templates['7:closing-survey'], undefined, 'closing survey disabled must hold')
  // Only the interrupted-send holds and the template read may run: no candidate enrollment
  // query and no INSERT/UPDATE on email_sends for a held template.
  const unexpected = held.queries.filter(sql => !sql.includes('FROM course_emails t JOIN courses c')
    && !sql.includes("status='unknown', delivery_uncertain=true"))
  assert.deepEqual(unexpected, [], 'closing survey disabled must hold')

  // Positive control: the same fixture passes the hold once the course toggle is true.
  const released = closingSurveyRun(true)
  const releasedSummary = await workEmails(released.pool, heldConfig, released.provider, heldNow)
  assert.equal(releasedSummary.templates['7:closing-survey'], undefined)
  assert.deepEqual(released.sent, [])
  assert.equal(released.queries.some(sql => sql.includes('FROM enrollments e JOIN users u')), false)
})
