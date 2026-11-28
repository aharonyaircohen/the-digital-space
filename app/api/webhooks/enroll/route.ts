import { opsLog, requestId } from '../../../../ops/log'
import { captureServerFailure } from '../../../../ops/sentry-server'
import config from '@payload-config'
import { getPayload } from 'payload'
import { readIntegrations } from '../../../../integrations/config'
import { intakeWebhook } from '../../../../integrations/intake'
import { validWebhookSignature } from '../../../../integrations/signature'

const maxBytes = 64 * 1024
const reply = (status: number, result: string) => Response.json({status: result}, {status, headers: {'Cache-Control': 'no-store'}})

export async function POST(request: Request) {
  const {webhookSecret} = readIntegrations()
  if (!webhookSecret) return reply(404, 'disabled')
  const reader = request.body?.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  if (reader) {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        return reply(413, 'body_too_large')
      }
      chunks.push(value)
    }
  }
  const body = Buffer.concat(chunks)
  if (!validWebhookSignature(webhookSecret, request.headers.get('x-webhook-timestamp'), request.headers.get('x-webhook-signature'), body)) {
    opsLog('webhook_rejected', requestId(request.headers), 401)
    return reply(401, 'unauthorized')
  }
  try {
    const payload = await getPayload({config})
    const result = await intakeWebhook(payload.db.pool, body)
    return reply(result === 'failed' ? 422 : 200, result)
  } catch (error) {
    opsLog('webhook_unavailable', requestId(request.headers), 503)
    captureServerFailure(error, 'request')
    return reply(503, 'unavailable')
  }
}
