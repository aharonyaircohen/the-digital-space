import { APIError, type Endpoint } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { resolveEmailSend } from './worker'

const resolve: Endpoint['handler'] = async req => {
  const forbidden = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const id = learnerRecordId(url.searchParams.get('id') ?? '')
  const resolution = url.searchParams.get('resolution')
  if (id === null || (resolution !== 'sent' && resolution !== 'resend')) throw new APIError('הבקשה אינה תקינה.', 400, null, true)
  try {
    const changed = await resolveEmailSend(req.payload.db.pool, id, resolution)
    return Response.json({status: changed ? 'resolved' : 'unchanged'}, {headers: {'Cache-Control': 'no-store'}})
  } catch {
    return Response.json({status: 'unavailable'}, {status: 503, headers: {'Cache-Control': 'no-store'}})
  }
}

export const emailEndpoints: Endpoint[] = [{path: '/email-send-resolve', method: 'post', handler: resolve}]
