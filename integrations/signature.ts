import { createHmac, timingSafeEqual } from 'node:crypto'

export const replaySeconds = 300

export function validWebhookSignature(secret: string, timestamp: string | null, signature: string | null,
  body: Uint8Array, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!timestamp || !/^\d{10}$/.test(timestamp) || Math.abs(nowSeconds - Number(timestamp)) > replaySeconds) return false
  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false
  const expected = createHmac('sha256', secret).update(timestamp).update('.').update(body).digest()
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))
}
