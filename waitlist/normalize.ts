import {domainToASCII} from 'node:url'
import {normalizePhone} from '../students/phone.ts'

export const unsafeText = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
export function normalizeName(value: string) {
  if (unsafeText.test(value)) throw new Error('invalid_name')
  const name = value.normalize('NFC').trim().replace(/\s+/gu, ' ')
  if (!name || name.length > 120) throw new Error('invalid_name')
  return name
}
export function normalizeEmail(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  if (unsafeText.test(trimmed)) throw new Error('invalid_email')
  const parts = trimmed.split('@')
  const domain = parts.length === 2 ? domainToASCII(parts[1]).toLowerCase() : ''
  const local = parts[0]
  if (!local || local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/i.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')
    || !domain.includes('.') || domain.split('.').some(p => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p))) throw new Error('invalid_email')
  const email = local.toLowerCase() + '@' + domain
  if (email.length > 254) throw new Error('invalid_email')
  return email
}
export function normalizeContactPhone(value: string): string | null {
  if (!value.trim()) return null
  if (unsafeText.test(value)) throw new Error('invalid_phone')
  const phone = normalizePhone(value)
  if (!phone) throw new Error('invalid_phone')
  return phone
}
