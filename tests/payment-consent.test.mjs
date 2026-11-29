import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONSENT_GRACE_MS,
  CONSENT_MISSING,
  CONSENT_YES,
  consentLabelFor,
  courseIdOf,
  formatConsentLabel,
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

test('when paid_at is missing, any same-course email consent still counts', () => {
  const unpaid = {...payment, paidAt: null}
  assert.equal(consentLabelFor(unpaid, [consent({createdAt: new Date('2026-12-01T00:00:00.000Z')})]),
    'כן, 2026-12-01T00:00:00.000Z, v1')
  assert.equal(consentLabelFor(unpaid, []), CONSENT_MISSING)
})
