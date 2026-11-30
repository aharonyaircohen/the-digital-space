import assert from 'node:assert/strict'
import test from 'node:test'
import {hashCopyPlan, isFullyCopied, keysNotCopied, markBodyDates, planBeforeCopy, planCopy,
  shiftByDays, shiftDaysForFirstDate} from '../emails/copy-set.ts'

const at = iso => new Date(iso)
const template = (key, extra = {}) => ({
  id: key, updatedAt: '2026-01-01T00:00:00.000Z',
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

test('a shifted wall-clock time inside the spring-forward gap has no instant and is never invented', () => {
  // 26.3 02:50–03:10 is +02:00; the next day's 02:00–03:00 does not exist.
  assert.throws(() => shiftByDays(at('2026-03-26T00:50:00.000Z'), 1), /המועד המקומי אינו קיים/)
  const source = [template('gap', {sendAt: '2026-03-26T00:50:00.000Z', sendUntil: '2026-03-26T01:10:00.000Z'})]
  const plan = planCopy(source, 42, [], 1)
  assert.equal(plan.created.length, 1)
  const item = plan.created[0]
  assert.match(item.error, /המועד המקומי אינו קיים אחרי המעבר לשעון קיץ/)
  assert.equal(item.newSendAt, null)
  assert.equal(item.newSendUntil, '2026-03-27T00:10:00.000Z')
  assert.equal(item.data, null, 'a failing row is never ready to insert')
})

test('the repeated fall-back hour keeps the source offset and stays a valid window', () => {
  // 25.10 01:20 and 01:50 exist twice; the source (24.10 01:20 IDT, +03:00) keeps that offset.
  assert.equal(shiftByDays(at('2026-10-23T22:20:00.000Z'), 1).toISOString(), '2026-10-24T22:20:00.000Z')
  const source = [template('fallback', {sendAt: '2026-10-23T22:20:00.000Z', sendUntil: '2026-10-23T22:50:00.000Z'})]
  const item = planCopy(source, 42, [], 1).created[0]
  assert.equal(item.error, null)
  assert.equal(item.newSendAt, '2026-10-24T22:20:00.000Z')
  assert.equal(item.newSendUntil, '2026-10-24T22:50:00.000Z')
  assert.ok(Date.parse(item.newSendUntil) > Date.parse(item.newSendAt))
  assert.equal(item.data.sendAt, item.newSendAt)
})

test('a reversed shifted window is marked with the same rule as the collection hook', () => {
  const source = [template('reversed', {sendAt: '2026-04-01T10:00:00.000Z', sendUntil: '2026-04-01T09:00:00.000Z'})]
  const item = planCopy(source, 42, [], 0).created[0]
  assert.equal(item.error, 'סוף חלון השליחה צריך להיות אחרי מועד השליחה.')
  assert.equal(item.data, null)
})

test('a copy counts as already present only when every planned draft matches the target row', () => {
  const source = [
    template('a', {sendAt: '2026-03-26T19:00:00.000Z', sendUntil: '2026-03-27T19:00:00.000Z',
      body: '7.12', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'}),
    template('b', {title: 'שני', status: 'draft'}),
  ]
  const plan = planCopy(source, 42, [], 2)
  const rows = plan.created.map(item => ({
    key: item.data.key, title: item.data.title, trigger: item.data.trigger,
    status: item.data.status, subject: item.data.subject, body: item.data.body,
    ctaLabel: item.data.ctaLabel, ctaUrl: item.data.ctaUrl,
    sendAt: item.data.sendAt ? new Date(item.data.sendAt) : null,
    sendUntil: item.data.sendUntil, notBefore: item.data.notBefore,
  }))
  assert.equal(isFullyCopied(plan.created, rows), true, 'Date objects and ISO strings compare alike')
  assert.equal(isFullyCopied(plan.created, rows.slice(0, 1)), false, 'one missing key is not a full copy')
  assert.equal(isFullyCopied([], rows), false)
  const changed = (index, patch) => rows.map((row, i) => i === index ? {...row, ...patch} : row)
  assert.equal(isFullyCopied(plan.created, changed(0, {status: 'approved'})), false)
  assert.equal(isFullyCopied(plan.created, changed(0, {title: 'שונה'})), false)
  assert.equal(isFullyCopied(plan.created, changed(0, {body: 'שונה'})), false)
  assert.equal(isFullyCopied(plan.created, changed(0, {sendAt: '2026-03-26T19:00:00.000Z'})), false)
  assert.equal(isFullyCopied(plan.created, changed(0, {ctaUrl: null})), false)
  assert.equal(isFullyCopied(plan.created, changed(1, {sendAt: '2026-01-01T00:00:00.000Z'})), false)
  const failing = planCopy([template('gap', {sendAt: '2026-03-26T00:50:00.000Z'})], 42, [], 1)
  assert.equal(isFullyCopied(failing.created, [{...rows[0], key: 'gap'}]), false, 'a row with no insertable data never counts')
})

const shiftedSource = [
  template('a', {sendAt: '2026-03-26T19:00:00.000Z', sendUntil: '2026-03-27T19:00:00.000Z',
    body: '7.12', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'}),
  template('b', {title: 'שני', status: 'draft', notBefore: '2026-03-20T19:00:00.000Z'}),
  template('c', {title: 'שלישי'}),
]
const copiedRows = items => items.map(item => ({
  key: item.data.key, title: item.data.title, trigger: item.data.trigger,
  status: item.data.status, subject: item.data.subject, body: item.data.body,
  ctaLabel: item.data.ctaLabel, ctaUrl: item.data.ctaUrl,
  sendAt: item.data.sendAt ? new Date(item.data.sendAt) : null,
  sendUntil: item.data.sendUntil, notBefore: item.data.notBefore,
}))

test('planBeforeCopy on an empty target is the original create-all preview plan', () => {
  const requested = planCopy(shiftedSource, 42, [], 2)
  const prior = planBeforeCopy(shiftedSource, 42, [], 2)
  assert.deepEqual(prior, requested)
  assert.equal(hashCopyPlan(prior, shiftedSource, 42), hashCopyPlan(requested, shiftedSource, 42))
  assert.equal(isFullyCopied(prior.created, []), false)
})

test('planBeforeCopy on a fully copied target still matches the create-all preview', () => {
  const requested = planCopy(shiftedSource, 42, [], 2)
  const rows = copiedRows(requested.created)
  assert.deepEqual(keysNotCopied(requested.created, rows), [])
  const prior = planBeforeCopy(shiftedSource, 42, rows, 2)
  assert.deepEqual(prior, requested)
  assert.equal(isFullyCopied(prior.created, rows), true)
  assert.equal(hashCopyPlan(prior, shiftedSource, 42), hashCopyPlan(requested, shiftedSource, 42))
})

test('planBeforeCopy keeps a differing overlapping key as skipped before the copy', () => {
  const requested = planCopy(shiftedSource, 42, [], 2)
  const rows = copiedRows(requested.created)
  const overlap = 1
  const overlappingKey = requested.created[overlap].key
  rows[overlap] = {...rows[overlap], title: 'Existing title', body: 'Original body',
    sendAt: '2027-01-01T10:00:00.000Z'}
  assert.deepEqual(keysNotCopied(requested.created, rows), [overlappingKey])
  const skipped = planCopy(shiftedSource, 42, [overlappingKey], 2)
  const prior = planBeforeCopy(shiftedSource, 42, rows, 2)
  assert.deepEqual(prior, skipped)
  assert.equal(isFullyCopied(prior.created, rows), true)
  assert.equal(hashCopyPlan(prior, shiftedSource, 42), hashCopyPlan(skipped, shiftedSource, 42))
  assert.notEqual(hashCopyPlan(prior, shiftedSource, 42), hashCopyPlan(requested, shiftedSource, 42))
  assert.equal(isFullyCopied(planCopy(shiftedSource, 42, [], 3).created, rows), false, 'a different shift does not fit')
  assert.equal(isFullyCopied(requested.created, rows), false, 'an empty skip list does not fit a differing overlap')
})

test('a plan hash is stable and covers source revisions, target, shift and planned rows', () => {
  const source = [template('a'), template('b', {subject: 'נושא אחר'})]
  const plan = planCopy(source, 7, [], 2)
  const hash = hashCopyPlan(plan, source, 7)
  assert.match(hash, /^[a-f0-9]{64}$/)
  assert.equal(hashCopyPlan(planCopy(source, 7, [], 2), source, 7), hash)
  assert.notEqual(hashCopyPlan(plan, source, 8), hash)
  assert.notEqual(hashCopyPlan(planCopy(source, 7, [], 3), source, 7), hash)
  assert.notEqual(hashCopyPlan(planCopy(source, 7, ['a'], 2), source, 7), hash)
  assert.notEqual(hashCopyPlan(plan, [{...source[0], updatedAt: '2026-02-02T00:00:00.000Z'}, source[1]], 7), hash)
  assert.notEqual(hashCopyPlan(planCopy([{...source[0]}, {...source[1], subject: 'שינוי'}], 7, [], 2), [{...source[0]}, {...source[1], subject: 'שינוי'}], 7), hash)
})
