import type {Pool} from '../database/transaction.ts'
import {encodeStudentCsv} from '../students/csv.ts'
import {latestMarketingOptInCtes, type MarketingOptInRecord} from './marketing-opt-in.ts'

export const UNPAID_CONSENT_NOTICE = 'For personal follow-up only. Do not send marketing email without marketing consent.'
export const UNPAID_CONSENTS_COLUMNS = ['Name', 'Email', 'Phone', 'Consent date', 'Course', 'Marketing consent'] as const

export type UnpaidConsentRow = {
  id: number
  name: string
  email: string
  phone: string
  consentDate: string
  course: string
  marketingOptIn: string
}

type UnpaidConsentDbRow = {
  id: number
  name: string | null
  email: string | null
  phone: string | null
  created_at: Date | string
  course: string | null
  normalized_email: string | null
  address: string | null
  opted_in: boolean | null
}

// One query over existing tables: the latest consent per course + normalized email
// (lower(btrim(...))), then drop anyone with a successful payment (login or payer email,
// same course — the inverse of paymentEmails) or an active enrollment for that course.
// A refund does not undo a payment. The shared marketing CTEs read the same snapshot.
const listSql = `
  -- unpaid-consents: latest consent per course and normalized email
  WITH latest_consents AS (
    SELECT DISTINCT ON (lower(btrim(c.email)), c.course_id)
      c.id,
      btrim(concat_ws(' ', btrim(c.first_name), btrim(c.last_name))) AS name,
      btrim(c.email) AS email,
      btrim(c.phone) AS phone,
      c.course_id,
      c.created_at
    FROM course_consents c
    WHERE c.course_id IS NOT NULL AND btrim(c.email) <> ''
    ORDER BY lower(btrim(c.email)), c.course_id, c.created_at DESC, c.id DESC
  ),
  unpaid AS (
    SELECT l.id, l.name, l.email, l.phone, l.created_at, coalesce(course.title, '') AS course
    FROM latest_consents l
    LEFT JOIN courses course ON course.id = l.course_id
    WHERE l.created_at <= now() - interval '2 hours'
      AND NOT EXISTS (
        SELECT 1 FROM payments p
        WHERE p.course_id = l.course_id
          AND p.provider IN ('grow', 'coupon')
          AND p.paid_at IS NOT NULL
          AND (
            lower(btrim(p.login_email)) = lower(btrim(l.email))
            OR lower(btrim(p.payer_email)) = lower(btrim(l.email))
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM enrollments e
        JOIN users u ON u.id = e.user_id
        WHERE e.course_id = l.course_id
          AND e.revoked_at IS NULL
          AND lower(btrim(u.email)) = lower(btrim(l.email))
      )
  ),
  requested AS (
    SELECT DISTINCT normalize_email_address(email) AS normalized
    FROM unpaid
    WHERE normalize_email_address(email) <> ''
  ),${latestMarketingOptInCtes}
  SELECT u.id, u.name, u.email, u.phone, u.created_at, u.course,
         m.normalized_email, m.address, m.opted_in
  FROM unpaid u
  LEFT JOIN marketing_status m ON m.normalized_email = normalize_email_address(u.email)
  ORDER BY u.created_at DESC, u.id DESC`

export function marketingOptInLabel(record: MarketingOptInRecord | undefined): string {
  return record?.optedIn ? `Yes, ${record.email}` : 'No'
}

function isoDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(+date) ? String(value) : date.toISOString()
}

/** Shared read-only result for both the admin JSON view and the CSV export. */
export async function listUnpaidConsents(pool: Pick<Pool, 'query'>): Promise<UnpaidConsentRow[]> {
  const {rows} = await pool.query<UnpaidConsentDbRow>(listSql)
  return rows.map(row => ({
    id: row.id,
    name: row.name ?? '',
    email: row.email ?? '',
    phone: row.phone ?? '',
    consentDate: isoDate(row.created_at),
    course: row.course ?? '',
    marketingOptIn: marketingOptInLabel(
      row.opted_in === true && row.normalized_email
        ? {email: row.address || row.normalized_email, optedIn: true}
        : undefined,
    ),
  }))
}

/** The warning is a page header only; the CSV stays a clean, aligned table. */
export async function buildUnpaidConsentsCsv(pool: Pick<Pool, 'query'>): Promise<string> {
  const rows = await listUnpaidConsents(pool)
  return encodeStudentCsv(UNPAID_CONSENTS_COLUMNS, rows.map(row => [
    row.name, row.email, row.phone, row.consentDate, row.course, row.marketingOptIn,
  ]))
}
