import {growEmail} from '../grow/notification.ts'
import {normalizePhone} from '../students/phone.ts'
import {isValidCouponCode, normalizeCouponCode} from './coupon-code.ts'
import {COUPON_ERRORS} from './coupon-errors.ts'

export type ConsentFields = {
  firstName: string
  lastName: string
  email: string
  phone: string | null
  scholarshipCode: string | null
  marketingOptIn: boolean
}

export type ConsentParseResult =
  | {ok: true; value: ConsentFields}
  | {ok: false; error: string}

function textField(value: unknown, max = 80) {
  if (typeof value !== 'string') return ''
  return value.trim().replace(/\s+/g, ' ').slice(0, max)
}

export function parseConsentForm(data: FormData): ConsentParseResult {
  if (data.get('safety') !== 'on') {
    return {ok: false, error: 'יש לאשר את הודעת הבטיחות לפני המעבר לתשלום.'}
  }
  const firstName = textField(data.get('firstName'))
  const lastName = textField(data.get('lastName'))
  const email = growEmail(data.get('email'))
  const rawPhone = textField(data.get('phone'), 30)
  const phone = rawPhone ? normalizePhone(rawPhone) ?? rawPhone : null
  if (!firstName || !lastName) {
    return {ok: false, error: 'יש למלא שם פרטי ושם משפחה.'}
  }
  if (!email) {
    return {ok: false, error: 'יש למלא כתובת אימייל תקינה.'}
  }
  const scholarshipCode = normalizeCouponCode(data.get('scholarshipCode'))
  if (scholarshipCode && !isValidCouponCode(scholarshipCode)) {
    return {ok: false, error: COUPON_ERRORS.invalid}
  }
  const marketingOptIn = data.get('marketing') === 'on'
  return {ok: true, value: {firstName, lastName, email, phone, scholarshipCode, marketingOptIn}}
}
