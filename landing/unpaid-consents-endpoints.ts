import {APIError, type Endpoint, type PayloadRequest} from 'payload'
import {buildUnpaidConsentsCsv, listUnpaidConsents} from './unpaid-consents.ts'

const privateHeaders = {'Cache-Control': 'no-store'}

export function requireUnpaidConsentsAdmin(req: Pick<PayloadRequest, 'user'>) {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('You do not have permission to perform this action.', 403, null, true)
}

const list: Endpoint['handler'] = async req => {
  requireUnpaidConsentsAdmin(req)
  return Response.json({rows: await listUnpaidConsents(req.payload.db.pool)}, {headers: privateHeaders})
}

const exportCsv: Endpoint['handler'] = async req => {
  requireUnpaidConsentsAdmin(req)
  return new Response(await buildUnpaidConsentsCsv(req.payload.db.pool), {
    headers: {
      ...privateHeaders,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="unpaid-consents.csv"',
    },
  })
}

export const unpaidConsentsEndpoints: Endpoint[] = [
  {path: '/unpaid-consents', method: 'get', handler: list},
  {path: '/unpaid-consents-export', method: 'get', handler: exportCsv},
]
