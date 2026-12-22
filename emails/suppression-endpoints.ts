import {suppressionAdminOperation} from './suppression-admin.ts'
import { APIError, type Endpoint, type PayloadRequest } from 'payload'
import { readWebhookBody } from '../integrations/webhook-body'
import { addSuppression, clearSuppression, findActiveSuppression, normalizeSuppressionEmail } from './suppression'

const json = (body: object, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}})
const forbidden = () => new APIError('You do not have permission to perform this action.', 403, null, true)
const invalid = () => new APIError('Invalid request.', 400, null, true)

async function requireAdmin(req: PayloadRequest) {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.method !== 'GET' && req.headers.get('origin') !== origin) throw forbidden()
  if (req.method === 'GET' && req.headers.get('origin') && req.headers.get('origin') !== origin) throw forbidden()
  return req
}

const lookup: Endpoint['handler'] = async req => {
  await requireAdmin(req)
  const email = new URL(req.url!).searchParams.get('email') ?? ''
  const row = await findActiveSuppression(req.payload.db.pool, email)
  return json({suppressed: row !== null, row}, 200)
}

async function readBody(req: PayloadRequest) {
  const {body, oversized} = await readWebhookBody(req)
  if (oversized) throw invalid()
  try {
    const raw: unknown = JSON.parse(new TextDecoder().decode(body))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid()
    return raw as Record<string, unknown>
  } catch (error) {
    if (error instanceof APIError) throw error
    throw invalid()
  }
}

const add: Endpoint['handler'] = async req => {
  await requireAdmin(req)
  const body = await readBody(req)
  const row = await suppressionAdminOperation(() => addSuppression(req.payload.db.pool, {
    email: body.email, reason: body.reason, note: body.note, adminId: Number(req.user!.id),
  }))
  return json({status: 'added', row})
}

const clear: Endpoint['handler'] = async req => {
  await requireAdmin(req)
  const body = await readBody(req)
  const row = await suppressionAdminOperation(() => clearSuppression(req.payload.db.pool, {
    id: body.id, email: body.email, confirm: body.confirm, note: body.note, adminId: Number(req.user!.id),
  }))
  return json({status: 'cleared', row})
}

export const suppressionEndpoints: Endpoint[] = [
  {path: '/email-suppression-lookup', method: 'get', handler: lookup},
  {path: '/email-suppression-add', method: 'post', handler: add},
  {path: '/email-suppression-clear', method: 'post', handler: clear},
]

export {normalizeSuppressionEmail}
