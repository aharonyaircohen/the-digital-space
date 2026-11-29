import type {Pool} from '../database/transaction.ts'

export const CONSENT_GRACE_MS = 24 * 60 * 60 * 1000
export const CONSENT_MISSING = 'חסרה'
export const CONSENT_YES = 'כן'

export type PaymentConsentInput = {
  provider?: string | null
  courseId?: number | null
  loginEmail?: string | null
  payerEmail?: string | null
  paidAt?: Date | string | null
}

export type ConsentRecord = {
  courseId: number | null
  email: string | null
  createdAt: Date | string
  wordingVersion: string
}

export type ConsentMatch =
  | {status: 'yes'; createdAt: Date; wordingVersion: string}
  | {status: 'yes'; assumed: true}
  | {status: 'missing'}

export function courseIdOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  if (value && typeof value === 'object' && 'id' in value) return courseIdOf((value as {id: unknown}).id)
  return null
}

export function normalizeConsentEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function paymentEmails(payment: PaymentConsentInput): string[] {
  return [...new Set([payment.loginEmail, payment.payerEmail].map(normalizeConsentEmail).filter(Boolean))]
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (value == null || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(+date) ? null : date
}

export function matchPaymentConsent(payment: PaymentConsentInput, consents: readonly ConsentRecord[]): ConsentMatch {
  const emails = paymentEmails(payment)
  const courseId = payment.courseId ?? null
  const paidAt = asDate(payment.paidAt)
  const deadline = paidAt ? new Date(paidAt.getTime() + CONSENT_GRACE_MS) : null
  const matches = consents.flatMap(consent => {
    if (courseId == null || consent.courseId !== courseId) return []
    if (!emails.length || !emails.includes(normalizeConsentEmail(consent.email))) return []
    const createdAt = asDate(consent.createdAt)
    if (!createdAt) return []
    if (deadline && createdAt.getTime() > deadline.getTime()) return []
    return [{createdAt, wordingVersion: consent.wordingVersion}]
  })
  matches.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
  const latest = matches[0]
  if (latest) return {status: 'yes', createdAt: latest.createdAt, wordingVersion: latest.wordingVersion}
  if (payment.provider === 'coupon') return {status: 'yes', assumed: true}
  return {status: 'missing'}
}

export function formatConsentLabel(match: ConsentMatch): string {
  if (match.status === 'missing') return CONSENT_MISSING
  if ('assumed' in match) return CONSENT_YES
  return `${CONSENT_YES}, ${match.createdAt.toISOString()}, ${match.wordingVersion}`
}

export function consentLabelFor(payment: PaymentConsentInput, consents: readonly ConsentRecord[]): string {
  return formatConsentLabel(matchPaymentConsent(payment, consents))
}

export async function consentLabelsForPayments(pool: Pool, payments: PaymentConsentInput[]): Promise<string[]> {
  const courseIds = [...new Set(payments.map(payment => payment.courseId).filter((id): id is number => id != null))]
  const emails = [...new Set(payments.flatMap(paymentEmails))]
  const consents = courseIds.length && emails.length ? await loadConsents(pool, courseIds, emails) : []
  return payments.map(payment => consentLabelFor(payment, consents))
}

export async function loadPaymentConsentLabel(pool: Pool, payment: PaymentConsentInput): Promise<string> {
  const [label] = await consentLabelsForPayments(pool, [payment])
  return label
}

async function loadConsents(pool: Pool, courseIds: number[], emails: string[]): Promise<ConsentRecord[]> {
  const {rows} = await pool.query<{
    course_id: number | null
    email: string | null
    created_at: Date | string
    wording_version: string
  }>(
    `SELECT course_id, email, created_at, wording_version
     FROM course_consents
     WHERE course_id = ANY($1::int[])
       AND lower(btrim(email)) = ANY($2::text[])`,
    [courseIds, emails],
  )
  return rows.map(row => ({
    courseId: row.course_id,
    email: row.email,
    createdAt: row.created_at,
    wordingVersion: row.wording_version,
  }))
}
