import assert from 'node:assert/strict'
import test from 'node:test'
import {
  consentListUrl, courseEmailSendListUrl, emailBuckets, emailSendListUrl, emptyCourse,
  enrollmentListUrl, parseCourseOverviewId, paymentListUrl, percent, signedInListUrl, statusValue,
  surveyListUrl, unsubscribeListUrl,
} from '../admin/course-overview.ts'

test('percent is 0 without a positive total and otherwise rounds to a 0–100 share', () => {
  assert.equal(percent(0, 0), 0)
  assert.equal(percent(1, 0), 0)
  assert.equal(percent(0, 4), 0)
  assert.equal(percent(1, 4), 25)
  assert.equal(percent(2, 3), 67)
  assert.equal(percent(3, 3), 100)
  assert.equal(percent(5, 3), 100)
})

test('pending maps to the sending status used in email_sends', () => {
  assert.equal(statusValue('pending'), 'sending')
  assert.equal(statusValue('sent'), 'sent')
  assert.equal(statusValue('failed'), 'failed')
  assert.equal(statusValue('dead'), 'dead')
  assert.equal(statusValue('unknown'), 'unknown')
  assert.equal(statusValue('expired'), 'expired')
})

test('emptyCourse is all zeros and has no templates or PII fields', () => {
  const course = emptyCourse(42, '')
  assert.deepEqual(course.funnel, {
    consents: 0, growPayments: 0, couponPayments: 0, activeEnrollments: 0, signedIn: 0,
    beforeCount: 0, beforePercent: 0, afterCount: 0, afterPercent: 0, unsubscribed: 0,
  })
  assert.equal(course.sentTotal, 0)
  assert.deepEqual(course.templates, [])
  assert.equal(course.id, 42)
  const json = JSON.stringify(course)
  assert.equal(/@|email|name/i.test(json.replaceAll('"name":', '')), false)
})

test('list URLs use Payload where filters and never embed PII', () => {
  const courseId = 17
  const consent = new URL(consentListUrl(courseId), 'https://admin.example.invalid')
  assert.equal(consent.pathname, '/admin/collections/course-consents')
  assert.equal(consent.searchParams.get('where[course][equals]'), '17')

  const grow = new URL(paymentListUrl(courseId, 'grow'), 'https://admin.example.invalid')
  assert.equal(grow.pathname, '/admin/collections/payments')
  assert.equal(grow.searchParams.get('where[course][equals]'), '17')
  assert.equal(grow.searchParams.get('where[provider][equals]'), 'grow')
  assert.equal(grow.searchParams.get('where[paidAt][exists]'), 'true')
  assert.equal(grow.searchParams.get('where[refundedAt][exists]'), 'false')
  assert.equal(grow.searchParams.get('where[outcome][in][0]'), 'enrolled')
  assert.equal(grow.searchParams.get('where[outcome][in][1]'), 'already_enrolled')
  const coupon = new URL(paymentListUrl(courseId, 'coupon'), 'https://admin.example.invalid')
  assert.equal(coupon.searchParams.get('where[provider][equals]'), 'coupon')
  assert.equal(coupon.searchParams.get('where[outcome][in][0]'), 'enrolled')
  assert.equal(coupon.searchParams.get('where[outcome][in][1]'), 'already_enrolled')

  const enrollments = new URL(enrollmentListUrl(courseId), 'https://admin.example.invalid')
  assert.equal(enrollments.pathname, '/admin/collections/enrollments')
  assert.equal(enrollments.searchParams.get('where[revokedAt][exists]'), 'false')
  assert.equal(signedInListUrl(courseId), enrollmentListUrl(courseId))

  const opening = new URL(surveyListUrl(courseId, 'before'), 'https://admin.example.invalid')
  assert.equal(opening.pathname, '/admin/collections/survey-responses')
  assert.equal(opening.searchParams.get('where[stage][equals]'), 'before')

  const pending = new URL(emailSendListUrl(9, 'pending'), 'https://admin.example.invalid')
  assert.equal(pending.pathname, '/admin/collections/email-sends')
  assert.equal(pending.searchParams.get('where[courseEmail][equals]'), '9')
  assert.equal(pending.searchParams.get('where[status][equals]'), 'sending')

  const sent = new URL(courseEmailSendListUrl(courseId, 'sent'), 'https://admin.example.invalid')
  assert.equal(sent.searchParams.get('where[course][equals]'), '17')
  assert.equal(sent.searchParams.get('where[status][equals]'), 'sent')

  const unsubscribed = new URL(unsubscribeListUrl(courseId), 'https://admin.example.invalid')
  assert.equal(unsubscribed.searchParams.get('where[emailsUnsubscribedAt][exists]'), 'true')

  for (const url of [
    consentListUrl(courseId), paymentListUrl(courseId, 'grow'), enrollmentListUrl(courseId),
    surveyListUrl(courseId, 'after'), emailSendListUrl(9, 'dead'), unsubscribeListUrl(courseId),
  ]) {
    assert.equal(/@|example\.invalid/.test(url), false)
  }
  assert.ok(emailBuckets.includes('pending'))
})

test('parseCourseOverviewId uses the int4 learner id parser and treats a missing param as the dashboard', () => {
  assert.equal(parseCourseOverviewId(null), undefined)
  assert.equal(parseCourseOverviewId('42'), 42)
  assert.equal(parseCourseOverviewId('2147483647'), 2147483647)
  for (const raw of ['', '0', '01', '-1', '2147483648']) {
    assert.equal(parseCourseOverviewId(raw), null, raw)
  }
})
