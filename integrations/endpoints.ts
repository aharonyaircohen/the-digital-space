import { APIError, type Endpoint } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { processInbox } from './intake'
import { requeueUnconfigured, retryOutbox } from './worker'

const retry: Endpoint['handler'] = async req => {
  const forbidden = () => new APIError('You do not have permission to perform this action.', 403, null, true)
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const kind = url.searchParams.get('kind')
  const id = learnerRecordId(url.searchParams.get('id') ?? '')
  if (kind !== 'skipped' && (id === null || (kind !== 'inbox' && kind !== 'outbox'))) {
    throw new APIError('Invalid retry request.', 400, null, true)
  }
  try {
    if (kind === 'skipped') {
      const count = await requeueUnconfigured(req.payload.db.pool)
      return Response.json({status: 'queued', count}, {headers: {'Cache-Control': 'no-store'}})
    }
    const result = kind === 'inbox'
      ? await processInbox(req.payload.db.pool, id!)
      : await retryOutbox(req.payload.db.pool, id!) ? 'queued' : 'unchanged'
    return Response.json({status: result}, {headers: {'Cache-Control': 'no-store'}})
  } catch {
    // Keep database details and the stored enrollment payload out of logs and responses.
    return Response.json({status: 'unavailable'}, {status: 503, headers: {'Cache-Control': 'no-store'}})
  }
}

export const integrationEndpoints: Endpoint[] = [{path: '/integration-retry', method: 'post', handler: retry}]
