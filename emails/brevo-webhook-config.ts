import { createHash, timingSafeEqual } from 'node:crypto'

export type WebhookEnvironment = Readonly<Record<string, string | undefined>>

export function readBrevoWebhookConfig(env: WebhookEnvironment = process.env) {
  const token = env.BREVO_WEBHOOK_TOKEN || ''
  return {enabled: token.length >= 32, token}
}

export function matchesBrevoWebhookToken(candidate: string, configured: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  const equal = timingSafeEqual(digest(candidate), digest(configured))
  return equal && candidate.length > 0 && configured.length >= 32
}
