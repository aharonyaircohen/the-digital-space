import assert from 'node:assert/strict'
import test from 'node:test'
import {isValidCouponCode, normalizeCouponCode} from '../landing/coupon-code.ts'
import {COUPON_ERRORS} from '../landing/coupon-errors.ts'
import {COUPON_GUESS_LIMIT, isGuessLimited} from '../landing/coupon-rate.ts'
import {scholarshipFieldHint, scholarshipFieldLabel} from '../landing/site.ts'

test('coupon codes normalize to uppercase and reject empty or illegal values', () => {
  assert.equal(normalizeCouponCode('  ab-12_x '), 'AB-12_X')
  assert.equal(normalizeCouponCode(''), null)
  assert.equal(normalizeCouponCode('   '), null)
  assert.equal(isValidCouponCode('FULL-1'), true)
  assert.equal(isValidCouponCode('A'), true)
  assert.equal(isValidCouponCode('not a code!'), false)
  assert.equal(isValidCouponCode('-START'), false)
  assert.equal(isValidCouponCode('A'.repeat(41)), false)
})

test('guess rate limiting starts at eight attempts in the window', () => {
  assert.equal(COUPON_GUESS_LIMIT, 8)
  assert.equal(isGuessLimited(7), false)
  assert.equal(isGuessLimited(8), true)
  assert.equal(isGuessLimited(9), true)
})

test('scholarship field copy is clearly for a full discount, with Hebrew errors', () => {
  assert.equal(scholarshipFieldLabel, 'קוד מלגה (הנחה מלאה)')
  assert.match(scholarshipFieldHint, /הנחה חלקית/)
  assert.match(scholarshipFieldHint, /Grow/)
  for (const message of Object.values(COUPON_ERRORS)) {
    assert.match(message, /[א-ת]/)
  }
})
