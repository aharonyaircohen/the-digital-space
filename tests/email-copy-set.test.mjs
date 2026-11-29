import assert from 'node:assert/strict'
import test from 'node:test'
import {markBodyDates, planCopy, shiftByDays, shiftDaysForFirstDate} from '../emails/copy-set.ts'

const at = iso => new Date(iso)
const template = (key, extra = {}) => ({
  key, title: key, trigger: 'enrollment', status: 'approved',
  subject: 'נושא', body: 'גוף', ctaLabel: null, ctaUrl: null,
  sendAt: null, sendUntil: null, notBefore: null, ...extra,
})

test('calendar-day shift keeps wall-clock time across both 2026 Israel DST transitions', () => {
  // Spring forward on 2026-03-27 at 02:00: 21:00 IST -> 21:00 IDT is +23 UTC hours, not +48.
  assert.equal(shiftByDays(at('2026-03-26T19:00:00.000Z'), 2).toISOString(), '2026-03-28T18:00:00.000Z')
  assert.equal(shiftByDays(at('2026-03-28T18:00:00.000Z'), -2).toISOString(), '2026-03-26T19:00:00.000Z')
  // Fall back on 2026-10-25 at 02:00: 21:00 IDT -> 21:00 IST is +25 UTC hours.
  assert.equal(shiftByDays(at('2026-10-24T18:00:00.000Z'), 2).toISOString(), '2026-10-26T19:00:00.000Z')
  assert.equal(shiftByDays(at('2026-10-26T19:00:00.000Z'), -2).toISOString(), '2026-10-24T18:00:00.000Z')
  assert.equal(shiftByDays(at('2026-12-08T06:00:00.000Z'), 7).toISOString(), '2026-12-15T06:00:00.000Z')
})

test('a zero-day shift is the identity, including milliseconds', () => {
  const time = at('2026-03-26T19:00:00.123Z')
  assert.equal(shiftByDays(time, 0).toISOString(), time.toISOString())
  assert.equal(shiftByDays('2026-10-24T18:00:00.000Z', 0).toISOString(), '2026-10-24T18:00:00.000Z')
})

test('body dates are marked once, with valid day and month ranges only', () => {
  assert.equal(markBodyDates('מיום שני 7.12 עד 13.12'), 'מיום שני [[לבדוק 7.12]] עד [[לבדוק 13.12]]')
  assert.equal(markBodyDates('ב-7.12.2026 נפגשים, וגם 07.12'), 'ב-[[לבדוק 7.12.2026]] נפגשים, וגם [[לבדוק 07.12]]')
  assert.equal(markBodyDates('כבר [[לבדוק 7.12]] וגם 13.12'), 'כבר [[לבדוק 7.12]] וגם [[לבדוק 13.12]]')
  assert.equal(markBodyDates('[[טקסט 7.12 ו- 13.12]] וגם 1.5'), '[[טקסט 7.12 ו- 13.12]] וגם [[לבדוק 1.5]]')
  assert.equal(markBodyDates('גרסה 1.5 ו־version 2.3'), 'גרסה 1.5 ו־version 2.3')
  assert.equal(markBodyDates('13.13, 32.01, 0.5, 1.00'), '13.13, 32.01, 0.5, 1.00')
  assert.equal(markBodyDates(null), '')
})

test('preview reports skipped keys, keeps sources untouched and plans drafts only', () => {
  const source = [
    template('welcome', {body: 'מיום שני 7.12 עד 13.12', sendAt: '2026-03-26T19:00:00.000Z',
      sendUntil: '2026-03-27T19:00:00.000Z', notBefore: '2026-03-20T19:00:00.000Z', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'}),
    template('paused', {title: 'מושהה', status: 'paused', sendUntil: '2026-03-26T19:00:00.000Z'}),
    template('empty', {status: 'approved'}),
  ]
  const before = structuredClone(source)
  const plan = planCopy(source, 42, ['paused'], 2)
  assert.deepEqual(plan.skipped, [{key: 'paused', title: 'מושהה'}])
  assert.deepEqual(plan.created.map(item => item.key), ['welcome', 'empty'])
  assert.equal(plan.shiftDays, 2)
  assert.deepEqual(source, before, 'planning never changes the source objects')
  for (const item of plan.created) {
    assert.equal(item.status, 'draft')
    assert.equal(item.data.status, 'draft')
    assert.equal(item.data.course, 42)
  }
  const welcome = plan.created[0]
  assert.equal(welcome.oldSendAt, '2026-03-26T19:00:00.000Z')
  assert.equal(welcome.newSendAt, '2026-03-28T18:00:00.000Z')
  assert.equal(welcome.newSendUntil, '2026-03-29T19:00:00.000Z')
  assert.equal(welcome.newNotBefore, '2026-03-22T19:00:00.000Z')
  assert.equal(welcome.body, 'מיום שני [[לבדוק 7.12]] עד [[לבדוק 13.12]]')
  assert.equal(welcome.bodyMarked, true)
  assert.equal(welcome.data.ctaLabel, 'כניסה')
  assert.equal(welcome.data.ctaUrl, '{{courseUrl}}')
  const empty = plan.created[1]
  assert.deepEqual([empty.newSendAt, empty.newSendUntil, empty.newNotBefore], [null, null, null])
  assert.equal(empty.bodyMarked, false)
})

test('a new first date anchors on sendAt, with a fallback to the other timings', () => {
  const source = [
    template('later', {sendAt: '2026-03-28T18:00:00.000Z'}),
    template('first', {sendAt: '2026-03-26T19:00:00.000Z'}),
  ]
  assert.equal(shiftDaysForFirstDate(source, '2026-03-28'), 2)
  assert.equal(shiftDaysForFirstDate(source, '2026-03-25'), -1)
  assert.equal(shiftDaysForFirstDate(source, '2026-03-28T21:00:00+03:00'), 2)
  const onlyWindows = [
    template('a', {sendUntil: '2026-03-26T19:00:00.000Z'}),
    template('b', {notBefore: '2026-03-20T19:00:00.000Z'}),
  ]
  assert.equal(shiftDaysForFirstDate(onlyWindows, '2026-03-30'), 10)
  assert.throws(() => shiftDaysForFirstDate([template('none')], '2026-04-01'), /אין בקורס המקור/)
  assert.throws(() => shiftDaysForFirstDate(source, 'not-a-date'), /מועד ראשון חדש/)
})
