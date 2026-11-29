import { APIError, type Endpoint } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { resolveEmailSend } from './worker.ts'
import { readTestSendConfig, sendTestEmail, testSendProvider, testSendStore } from './test-send.ts'

const forbidden = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)
const invalid = () => new APIError('הבקשה אינה תקינה.', 400, null, true)
const headers = {'Cache-Control': 'no-store'}

const resolve: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const id = learnerRecordId(url.searchParams.get('id') ?? '')
  const resolution = url.searchParams.get('resolution')
  const confirmation = url.searchParams.get('confirmNotDelivered')
  if (id === null || (resolution !== 'sent' && resolution !== 'resend') || (confirmation !== null && confirmation !== '1')) {
    throw invalid()
  }
  try {
    const status = await resolveEmailSend(req.payload.db.pool, id,
      {resolution, adminId: Number(req.user.id), confirmedNotDelivered: confirmation === '1'})
    return Response.json({status}, {status: status === 'confirmation_required' ? 409 : 200, headers})
  } catch {
    return Response.json({status: 'unavailable'}, {status: 503, headers})
  }
}

async function readTestSendBody(req: Parameters<Endpoint['handler']>[0]) {
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw invalid()
  const reader = req.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    size += chunk.value.byteLength
    if (size > 4096) { await reader.cancel(); throw invalid() }
    text += decoder.decode(chunk.value, {stream: true})
  }
  try { return JSON.parse(text + decoder.decode()) } catch { throw invalid() }
}

const testSend: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const config = readTestSendConfig()
  if (!config.enabled) return Response.json({message: 'לא נמצא.'}, {status: 404, headers})
  const body = await readTestSendBody(req)
  const id = typeof body?.id === 'number' || typeof body?.id === 'string' ? learnerRecordId(String(body.id)) : null
  const to = typeof body?.to === 'string' ? body.to : ''
  if (id === null || !to) throw invalid()
  let provider
  try { provider = testSendProvider() } catch {
    return Response.json({message: 'שליחת הניסיון אינה מוגדרת כרגע.'}, {status: 503, headers})
  }
  try {
    const result = await sendTestEmail({
      config, store: testSendStore(req.payload.db.pool), provider,
      input: {templateId: id, to, admin: {id: Number(req.user.id), email: String(req.user.email ?? ''), name: typeof req.user.name === 'string' ? req.user.name : null}},
    })
    return Response.json(
      result.status === 200 ? {message: result.message, providerMessageId: result.providerMessageId} : {message: result.message},
      {status: result.status, headers},
    )
  } catch {
    return Response.json({message: 'לא ניתן לשלוח כרגע.'}, {status: 503, headers})
  }
}

export const emailEndpoints: Endpoint[] = [
  {path: '/email-send-resolve', method: 'post', handler: resolve},
  {path: '/email-test-send', method: 'post', handler: testSend},
]
