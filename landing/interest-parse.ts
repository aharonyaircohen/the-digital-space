import {growEmail} from '../grow/notification.ts'
import {normalizePhone} from '../students/phone.ts'

export const INTEREST_NAME_MAX = 120
export const INTEREST_EMAIL_MAX = 160
export const INTEREST_PHONE_MAX = 30
export const INTEREST_HONEYPOT_FIELD = 'website'

export type InterestFields = {
  name: string
  email: string
  phone: string | null
  marketingOptIn: boolean
  honeypot: string
}

export type InterestParseResult =
  | {ok: true; value: InterestFields}
  | {ok: false}

function compact(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

function raw(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseInterestForm(data: FormData): InterestParseResult {
  const name = compact(data.get('name'))
  const rawEmail = raw(data.get('email'))
  const phone = compact(data.get('phone'))
  if (!name || name.length > INTEREST_NAME_MAX || /[\u0000-\u001f\u007f]/.test(name)) {
    return {ok: false}
  }
  if (!rawEmail || rawEmail.length > INTEREST_EMAIL_MAX) return {ok: false}
  const email = growEmail(rawEmail)
  if (!email) return {ok: false}
  if (phone.length > INTEREST_PHONE_MAX || /[\u0000-\u001f\u007f]/.test(phone)) return {ok: false}
  return {
    ok: true,
    value: {
      name,
      email,
      phone: phone ? normalizePhone(phone) ?? phone : null,
      marketingOptIn: data.get('marketing') === 'on',
      honeypot: raw(data.get(INTEREST_HONEYPOT_FIELD)),
    },
  }
}
