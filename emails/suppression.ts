import { APIError } from 'payload'
import { inTransaction, type Pool } from '../database/transaction.ts'
import { lockSuppressionAddressSql, normalizeEmailAddress } from './normalize-address.ts'

export const suppressionReasons = ['manual', 'hard_bounce', 'complaint', 'invalid'] as const
export type SuppressionReason = (typeof suppressionReasons)[number]
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const normalizeSuppressionEmail = normalizeEmailAddress

export function isSuppressionReason(value: unknown): value is SuppressionReason {
  return typeof value === 'string' && (suppressionReasons as readonly string[]).includes(value)
}

// Active rows only; email is stored already normalized. Used by the outbox email worker.
export const activeSuppressionSql = (emailExpr = 'u.email') =>
  `NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.cleared_at IS NULL AND s.email = normalize_email_address(${emailExpr}))`

export type ActiveSuppression = {
  id: number
  email: string
  reason: SuppressionReason
  note: string | null
  createdAt: Date
  createdById: number | null
}

type Db = Pick<Pool, 'query'>
type CountReader = {query: (text: string) => Promise<{rows: Array<{n: number}>}>}

export async function countActiveSuppressions(db: CountReader) {
  const {rows} = await db.query('SELECT count(*)::int AS n FROM email_suppressions WHERE cleared_at IS NULL')
  return rows[0]?.n ?? 0
}

export async function findActiveSuppression(db: Db, email: string): Promise<ActiveSuppression | null> {
  const normalized = normalizeSuppressionEmail(email)
  if (!normalized) return null
  const {rows} = await db.query<ActiveSuppression>(
    `SELECT id, email, reason, note, created_at AS "createdAt", created_by_id AS "createdById"
     FROM email_suppressions WHERE email=normalize_email_address($1) AND cleared_at IS NULL LIMIT 1`,
    [normalized],
  )
  return rows[0] ?? null
}

function requireEmail(value: unknown) {
  const email = normalizeSuppressionEmail(typeof value === 'string' ? value : '')
  if (!email || !emailPattern.test(email)) throw new APIError('כתובת המייל אינה תקינה.', 400, null, true)
  return email
}

function requireReason(value: unknown) {
  if (!isSuppressionReason(value)) throw new APIError('יש לבחור סיבת חסימה תקינה.', 400, null, true)
  return value
}

function noteText(value: unknown) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new APIError('הבקשה אינה תקינה.', 400, null, true)
  const note = value.trim()
  return note || null
}

export async function addSuppression(db: Pool, input: {email: unknown; reason: unknown; note?: unknown; adminId?: number | null}) {
  const email = requireEmail(input.email)
  const reason = requireReason(input.reason)
  const note = noteText(input.note)
  try {
    return await inTransaction(db, async connection => {
      await connection.query(lockSuppressionAddressSql, [email])
      const {rows} = await connection.query<ActiveSuppression>(
        `INSERT INTO email_suppressions (email, reason, note, created_by_id, updated_at, created_at)
         VALUES ($1, $2, $3, $4, now(), now())
         RETURNING id, email, reason, note, created_at AS "createdAt", created_by_id AS "createdById"`,
        [email, reason, note, input.adminId ?? null],
      )
      return rows[0]
    })
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String((error as {code: unknown}).code) : ''
    if (code === '23505') throw new APIError('הכתובת כבר ברשימת החסימה.', 409, null, true)
    throw error
  }
}

export async function clearSuppression(db: Db, input: {
  id?: unknown
  email?: unknown
  confirm?: unknown
  note?: unknown
  adminId?: number | null
}) {
  const id = input.id === undefined || input.id === null || input.id === '' ? null : Number(input.id)
  const email = typeof input.email === 'string' ? normalizeSuppressionEmail(input.email) : ''
  if ((id === null || !Number.isSafeInteger(id) || id <= 0) && !email) {
    throw new APIError('הבקשה אינה תקינה.', 400, null, true)
  }
  const {rows: [row]} = await db.query<ActiveSuppression>(
    id
      ? `SELECT id, email, reason, note, created_at AS "createdAt", created_by_id AS "createdById"
         FROM email_suppressions WHERE id=$1 AND cleared_at IS NULL`
      : `SELECT id, email, reason, note, created_at AS "createdAt", created_by_id AS "createdById"
         FROM email_suppressions WHERE email=$1 AND cleared_at IS NULL LIMIT 1`,
    [id || email],
  )
  if (!row) throw new APIError('לא נמצאה חסימה פעילה לכתובת זו.', 404, null, true)
  if (row.reason === 'complaint' && input.confirm !== true && input.confirm !== '1') {
    throw new APIError('יש לאשר במפורש הסרת חסימה שהתווספה בעקבות תלונת ספאם.', 400, null, true)
  }
  const {rowCount} = await db.query(
    `UPDATE email_suppressions
     SET cleared_at=now(), cleared_by_id=$2, cleared_note=$3, updated_at=now()
     WHERE id=$1 AND cleared_at IS NULL`,
    [row.id, input.adminId ?? null, noteText(input.note)],
  )
  if (!rowCount) throw new APIError('לא נמצאה חסימה פעילה לכתובת זו.', 404, null, true)
  return row
}

// Caller holds a transaction. Use the same lock/active uniqueness as manual additions.
// A cleared event stays cleared on provider retries, even if its delivery row is unchanged.
export async function addSystemSuppression(db: Db, input: {
  email: string; reason: Exclude<SuppressionReason, 'manual'>; event: string; at: Date
}) {
  const email = normalizeSuppressionEmail(input.email)
  if (!email || !emailPattern.test(email)) return
  await db.query(lockSuppressionAddressSql, [email])
  await db.query(
    `INSERT INTO email_suppressions (email, reason, note, created_by_id, updated_at, created_at)
     SELECT $1::text, $2::enum_email_suppressions_reason, $3::text, NULL, now(), now()
     WHERE NOT EXISTS (SELECT 1 FROM email_suppressions WHERE email=$1::text
       AND (cleared_at IS NULL OR cleared_at >= $4::timestamptz))
     ON CONFLICT (email) WHERE cleared_at IS NULL DO NOTHING`,
    [email, input.reason, 'brevo:' + input.event, input.at],
  )
}
