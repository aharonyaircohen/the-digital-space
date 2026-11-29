import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONSENT_GRACE_MS,
  CONSENT_MISSING,
  CONSENT_UNEVALUATED,
  CONSENT_YES,
  consentInputFromPaymentData,
  consentLabelFor,
  courseIdOf,
  createPaymentConsentBatcher,
  formatConsentLabel,
  getPaymentConsentBatcher,
  matchPaymentConsent,
  normalizeConsentEmail,
  paymentEmails,
} from '../landing/payment-consent.ts'

const paidAt = new Date('2026-11-29T18:00:00.000Z')
const courseId = 7
const payment = {
  provider: 'grow',
  courseId,
  loginEmail: 'learner@example.invalid',
  payerEmail: 'payer@example.invalid',
  paidAt,
}

const consent = (overrides = {}) => ({
  courseId,
  email: 'learner@example.invalid',
  createdAt: new Date('2026-11-29T17:00:00.000Z'),
  wordingVersion: 'v1',
  ...overrides,
})

test('course and email helpers normalize identifiers', () => {
  assert.equal(courseIdOf(12), 12)
  assert.equal(courseIdOf('12'), 12)
  assert.equal(courseIdOf({id: 12}), 12)
  assert.equal(courseIdOf({id: {id: '12'}}), 12)
  assert.equal(courseIdOf(12.5), null)
  assert.equal(courseIdOf('12a'), null)
  assert.equal(normalizeConsentEmail('  LEARNER@Example.Invalid  '), 'learner@example.invalid')
  assert.deepEqual(paymentEmails({loginEmail: ' A@example.invalid ', payerEmail: 'a@example.invalid'}), ['a@example.invalid'])
  assert.deepEqual(paymentEmails({loginEmail: 'a@example.invalid', payerEmail: 'b@example.invalid'}).sort(),
    ['a@example.invalid', 'b@example.invalid'])
  assert.deepEqual(paymentEmails({loginEmail: '  ', payerEmail: null}), [])
})

test('matching consent before payment shows yes with date and version', () => {
  const match = matchPaymentConsent(payment, [consent()])
  assert.deepEqual(match, {
    status: 'yes',
    createdAt: new Date('2026-11-29T17:00:00.000Z'),
    wordingVersion: 'v1',
  })
  assert.equal(formatConsentLabel(match), 'כן, 2026-11-29T17:00:00.000Z, v1')
})

test('consent is accepted up to 24 hours after paid_at, inclusive', () => {
  const insideAt = new Date(paidAt.getTime() + CONSENT_GRACE_MS)
  const inside = consent({createdAt: insideAt})
  const outside = consent({createdAt: new Date(paidAt.getTime() + CONSENT_GRACE_MS + 1), wordingVersion: 'v-late'})
  assert.equal(consentLabelFor(payment, [inside]), `כן, ${insideAt.toISOString()}, v1`)
  assert.equal(consentLabelFor(payment, [outside]), CONSENT_MISSING)
})

test('emails match case-insensitively on login_email or payer_email', () => {
  const byLogin = consent({email: '  LEARNER@EXAMPLE.INVALID '})
  const byPayer = consent({email: 'Payer@example.invalid'})
  assert.equal(matchPaymentConsent(payment, [byLogin]).status, 'yes')
  assert.equal(matchPaymentConsent({...payment, loginEmail: 'other@example.invalid'}, [byPayer]).status, 'yes')
  assert.equal(consentLabelFor({...payment, loginEmail: 'nobody@example.invalid', payerEmail: 'nobody-else@example.invalid'}, [byLogin, byPayer]), CONSENT_MISSING)
})

test('a consent on a different course does not count', () => {
  assert.equal(consentLabelFor(payment, [consent({courseId: 99})]), CONSENT_MISSING)
  assert.equal(consentLabelFor({...payment, courseId: null}, [consent()]), CONSENT_MISSING)
})

test('a payment with no email cannot match and is flagged missing', () => {
  assert.equal(consentLabelFor({...payment, loginEmail: ' ', payerEmail: null}, [consent({email: 'learner@example.invalid'})]), CONSENT_MISSING)
  assert.equal(consentLabelFor({...payment, loginEmail: null, payerEmail: null}, [consent()]), CONSENT_MISSING)
})

test('multiple consents pick the latest still inside the window', () => {
  const early = consent({createdAt: new Date('2026-11-20T10:00:00.000Z'), wordingVersion: 'v0'})
  const latest = consent({createdAt: new Date('2026-11-29T17:30:00.000Z'), wordingVersion: 'v2'})
  const tooLate = consent({createdAt: new Date(paidAt.getTime() + CONSENT_GRACE_MS + 60_000), wordingVersion: 'v3'})
  assert.equal(consentLabelFor(payment, [tooLate, early, latest]), 'כן, 2026-11-29T17:30:00.000Z, v2')
})

test('coupon payments always show yes, with details when a consent exists', () => {
  const coupon = {...payment, provider: 'coupon'}
  assert.equal(consentLabelFor(coupon, []), CONSENT_YES)
  assert.equal(consentLabelFor(coupon, [consent()]), 'כן, 2026-11-29T17:00:00.000Z, v1')
  assert.equal(consentLabelFor({...coupon, loginEmail: null, payerEmail: null}, []), CONSENT_YES)
})

test('grow payments without a timely consent stay a warning label only', () => {
  assert.equal(consentLabelFor(payment, []), CONSENT_MISSING)
  assert.equal(formatConsentLabel({status: 'missing'}), CONSENT_MISSING)
})

test('a non-coupon payment without paid_at is unevaluated, even when a consent exists', () => {
  const unpaid = {...payment, paidAt: null}
  const matching = consent({createdAt: new Date('2026-12-01T00:00:00.000Z')})
  assert.deepEqual(matchPaymentConsent(unpaid, [matching]), {status: 'unevaluated'})
  assert.equal(consentLabelFor(unpaid, [matching]), CONSENT_UNEVALUATED)
  assert.equal(consentLabelFor(unpaid, []), CONSENT_UNEVALUATED)
  assert.equal(consentLabelFor({...payment, paidAt: 'not-a-date'}, [matching]), CONSENT_UNEVALUATED)
  assert.equal(formatConsentLabel({status: 'unevaluated'}), CONSENT_UNEVALUATED)
})

test('coupon payments without paid_at still show yes', () => {
  const coupon = {...payment, provider: 'coupon', paidAt: null}
  assert.equal(consentLabelFor(coupon, []), CONSENT_YES)
  assert.equal(consentLabelFor(coupon, [consent()]), 'כן, 2026-11-29T17:00:00.000Z, v1')
})

test('consentInputFromPaymentData distinguishes omitted fields from explicit nulls', () => {
  const complete = consentInputFromPaymentData({
    id: 11,
    provider: 'grow',
    course: 7,
    loginEmail: 'learner@example.invalid',
    payerEmail: 'payer@example.invalid',
    paidAt,
  })
  assert.equal(complete.complete, true)
  assert.equal(complete.id, 11)
  assert.equal(complete.input.courseId, 7)

  const omitted = consentInputFromPaymentData({id: 11, consentStatus: 'כן'})
  assert.equal(omitted.complete, false)
  assert.equal(omitted.id, 11)
  assert.equal(omitted.input.provider, undefined)
  assert.equal(omitted.input.paidAt, undefined)

  const empty = consentInputFromPaymentData({
    id: 12,
    provider: 'grow',
    course: null,
    loginEmail: null,
    payerEmail: null,
    paidAt: null,
  })
  assert.equal(empty.complete, true)
  assert.equal(empty.input.courseId, null)
  assert.equal(empty.input.loginEmail, null)
  assert.equal(empty.input.paidAt, null)

  const fromSiblings = consentInputFromPaymentData({id: 13}, {
    provider: 'grow',
    course: {id: 7},
    loginEmail: 'learner@example.invalid',
    payerEmail: null,
    paidAt,
  })
  assert.equal(fromSiblings.complete, true)
  assert.equal(fromSiblings.input.courseId, 7)
})

test('the payment consent batcher loads once per tick and fills omitted fields by id', async () => {
  const consentRow = {
    course_id: courseId,
    email: 'learner@example.invalid',
    created_at: new Date('2026-11-29T17:00:00.000Z'),
    wording_version: 'v1',
  }
  const paymentRow = {
    id: 11,
    provider: 'grow',
    course_id: courseId,
    login_email: 'learner@example.invalid',
    payer_email: 'payer@example.invalid',
    paid_at: paidAt,
  }
  const calls = []
  const pool = {
    async query(sql, params) {
      calls.push({sql: String(sql), params})
      if (String(sql).includes('FROM course_consents')) return {rows: [consentRow]}
      if (String(sql).includes('FROM payments')) return {rows: [paymentRow]}
      throw new Error('unexpected query')
    },
  }
  const batcher = createPaymentConsentBatcher(pool)
  const complete = consentInputFromPaymentData({
    id: 11,
    provider: 'grow',
    course: courseId,
    loginEmail: 'learner@example.invalid',
    payerEmail: 'payer@example.invalid',
    paidAt,
  })
  const omitted = consentInputFromPaymentData({id: 11})
  const [fullLabel, omittedLabel, again] = await Promise.all([
    batcher.resolve(complete),
    batcher.resolve(omitted),
    batcher.resolve(complete),
  ])
  assert.equal(fullLabel, 'כן, 2026-11-29T17:00:00.000Z, v1')
  assert.equal(omittedLabel, fullLabel)
  assert.equal(again, fullLabel)
  assert.equal(calls.filter(call => call.sql.includes('FROM course_consents')).length, 1)
  assert.equal(calls.filter(call => call.sql.includes('FROM payments')).length, 1)
  const cached = await batcher.resolve(complete)
  assert.equal(cached, fullLabel)
  assert.equal(calls.filter(call => call.sql.includes('FROM course_consents')).length, 1)

  const incomplete = await createPaymentConsentBatcher(pool).resolve({input: {}, id: null, complete: false})
  assert.equal(incomplete, CONSENT_UNEVALUATED)

  const shared = {}
  assert.equal(getPaymentConsentBatcher(shared, pool), getPaymentConsentBatcher(shared, pool))
})
