import {APIError, type Endpoint} from 'payload'
import {encodeStudentCsv} from '../students/csv'

const handler: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('אין הרשאה לפעולה זו.', 403, null, true)
  const {rows} = await req.payload.db.pool.query(`
    SELECT p.provider, p.paid_at, c.title AS course, p.payer_name, p.payer_email, p.payer_phone, p.login_email, p.outcome, p.asmachta
    FROM payments p
    LEFT JOIN courses c ON c.id = p.course_id
    WHERE p.provider IN ('grow', 'coupon') AND p.paid_at IS NOT NULL AND p.refunded_at IS NULL
      AND p.outcome IN ('enrolled', 'already_enrolled')
    ORDER BY p.paid_at DESC, p.id DESC`)
  const labels: Record<string, string> = {enrolled: 'נרשם', already_enrolled: 'כבר היה רשום'}
  const csv = encodeStudentCsv(
    ['מועד תשלום', 'קורס', 'שם', 'אימייל', 'טלפון', 'אימייל כניסה', 'מצב', 'אסמכתא'],
    rows.map(row => [
      row.paid_at ? new Date(row.paid_at).toISOString() : '',
      row.course ?? '',
      row.payer_name ?? '',
      row.payer_email ?? '',
      row.payer_phone ?? '',
      row.login_email ?? '',
      labels[row.outcome] ?? row.outcome,
      row.provider === 'coupon' ? 'קופון' : (row.asmachta ?? ''),
    ]),
  )
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="grow-payers.csv"',
      'Cache-Control': 'no-store',
    },
  })
}

export const paymentExportEndpoints: Endpoint[] = [{path: '/payments-export', method: 'get', handler}]
