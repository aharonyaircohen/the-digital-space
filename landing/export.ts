import {APIError, type Endpoint} from 'payload'
import type {Pool} from '../database/transaction.ts'
import {encodeStudentCsv} from '../students/csv'
import {consentLabelsForPayments} from './payment-consent'
import {marketingOptInByCourseEmail, normalizeMarketingEmail} from './marketing-opt-in'

type PayerRow = {
  provider: string
  paid_at: Date | string | null
  course_id: number | null
  course: string | null
  payer_name: string | null
  payer_email: string | null
  payer_phone: string | null
  login_email: string | null
  outcome: string
  asmachta: string | null
}

const outcomeLabels: Record<string, string> = {enrolled: 'נרשם', already_enrolled: 'כבר היה רשום'}

export async function buildPayersCsv(pool: Pool) {
  const {rows} = await pool.query(`
    SELECT p.provider, p.paid_at, p.course_id, c.title AS course, p.payer_name, p.payer_email, p.payer_phone, p.login_email, p.outcome, p.asmachta
    FROM payments p
    LEFT JOIN courses c ON c.id = p.course_id
    WHERE p.provider IN ('grow', 'coupon') AND p.paid_at IS NOT NULL AND p.refunded_at IS NULL
      AND p.outcome IN ('enrolled', 'already_enrolled')
    ORDER BY p.paid_at DESC, p.id DESC`) as {rows: PayerRow[]}
  const payments = rows.map(row => ({
    provider: row.provider,
    courseId: row.course_id,
    loginEmail: row.login_email,
    payerEmail: row.payer_email,
    paidAt: row.paid_at,
  }))
  const labels = await consentLabelsForPayments(pool, payments)
  const courseIds = [...new Set(rows.map(row => row.course_id).filter((id): id is number => id != null))]
  const emails = [...new Set(rows.flatMap(row => [row.login_email, row.payer_email].map(normalizeMarketingEmail).filter(Boolean)))]
  const marketing = await marketingOptInByCourseEmail(pool, courseIds, emails)
  const marketingLabel = (row: PayerRow) => {
    const courseId = row.course_id
    if (courseId == null) return 'לא'
    const login = normalizeMarketingEmail(row.login_email)
    const payer = normalizeMarketingEmail(row.payer_email)
    // The login address is the account being enrolled, so prefer its consent.
    const matching = (login ? marketing.get(`${courseId}|${login}`) : undefined)?.optedIn
      ? marketing.get(`${courseId}|${login}`)
      : (payer ? marketing.get(`${courseId}|${payer}`) : undefined)?.optedIn
        ? marketing.get(`${courseId}|${payer}`)
        : undefined
    return matching ? `כן, ${matching.email}` : 'לא'
  }
  return encodeStudentCsv(
    ['מועד תשלום', 'קורס', 'שם', 'אימייל', 'טלפון', 'אימייל כניסה', 'מצב', 'אסמכתא', 'הסכמה', 'הסכמה לדיוור'],
    rows.map((row, index) => [
      row.paid_at ? new Date(row.paid_at).toISOString() : '',
      row.course ?? '',
      row.payer_name ?? '',
      row.payer_email ?? '',
      row.payer_phone ?? '',
      row.login_email ?? '',
      outcomeLabels[row.outcome] ?? row.outcome,
      row.provider === 'coupon' ? 'קופון' : (row.asmachta ?? ''),
      labels[index],
      marketingLabel(row),
    ]),
  )
}

const handler: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('אין הרשאה לפעולה זו.', 403, null, true)
  return new Response(await buildPayersCsv(req.payload.db.pool), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="grow-payers.csv"',
      'Cache-Control': 'no-store',
    },
  })
}

export const paymentExportEndpoints: Endpoint[] = [{path: '/payments-export', method: 'get', handler}]
