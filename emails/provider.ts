import { captureProvider } from './capture.ts'
import type { EmailConfig } from './config.ts'
import type { RenderedEmail } from './render.ts'
export const emailProviderTimeoutMs = 15_000

export type OutgoingEmail = RenderedEmail & {to: {email: string; name: string}; unsubscribeUrl: string; tags: string[]; idempotencyKey: string; templateKey?: string}
// retry: clearly not accepted (429, connection refused before sending). rejected: refused for good (4xx).
// unknown: the provider may have accepted it (timeout, dropped connection, 5xx); never retried automatically.
export type SendResult = {ok: true; messageId: string | null; note?: string} | {ok: false; code: string; outcome: 'retry' | 'rejected' | 'unknown'}

// Failures that happen before the request reaches the provider.
const connectFailures = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])

export function classifyNetworkError(error: unknown): SendResult {
  const err = error as {name?: string; code?: string; cause?: {code?: string; name?: string}}
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return {ok: false, code: 'timeout', outcome: 'unknown'}
  const code = err?.cause?.code ?? err?.code
  if (code && connectFailures.has(code)) return {ok: false, code: 'connect_failed', outcome: 'retry'}
  return {ok: false, code: 'network_error', outcome: 'unknown'}
}
export type EmailProvider = {name: string; dryRun: boolean; send(email: OutgoingEmail): Promise<SendResult>}

// Dry run: never contacts a provider and never logs recipients or content.
export const logProvider: EmailProvider = {
  name: 'log', dryRun: true,
  async send() { return {ok: true, messageId: null} },
}

export function brevoProvider(config: EmailConfig, request: typeof fetch = fetch): EmailProvider {
  if (!config.apiKey || !config.from) throw new Error('Brevo email provider is not configured')
  const {apiKey, from, replyTo} = config
  return {
    name: 'brevo', dryRun: false,
    async send(email) {
      let response: Response
      try {
        response = await request('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: {'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json'},
          body: JSON.stringify({
            sender: from, to: [email.to], ...(replyTo ? {replyTo: {email: replyTo}} : {}),
            subject: email.subject, htmlContent: email.html, textContent: email.text, tags: email.tags,
            // Brevo deduplicates repeats of the same idempotencyKey (UUID, 30-minute TTL) with 400 duplicate_parameter.
            headers: {idempotencyKey: email.idempotencyKey, 'List-Unsubscribe': `<${email.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'},
          }),
          signal: AbortSignal.timeout(emailProviderTimeoutMs),
        })
      } catch (error) {
        return classifyNetworkError(error)
      }
      if (response.ok) {
        const body = await response.json().catch(() => ({})) as {messageId?: unknown}
        return {ok: true, messageId: typeof body.messageId === 'string' ? body.messageId.slice(0, 200) : null}
      }
      if (response.status === 429) return {ok: false, code: 'http_429', outcome: 'retry'}
      if (response.status >= 500) return {ok: false, code: 'http_' + response.status, outcome: 'unknown'}
      const body = await response.json().catch(() => ({})) as {code?: unknown}
      if (response.status === 400 && body.code === 'duplicate_parameter') return {ok: true, messageId: null, note: 'duplicate_idempotency_key'}
      return {ok: false, code: 'http_' + response.status, outcome: 'rejected'}
    },
  }
}

export function emailProvider(config: EmailConfig, request: typeof fetch = fetch, clock: () => Date = () => new Date()): EmailProvider {
  // The injected clock only affects capture timestamps; log and Brevo decisions are unchanged.
  if (config.transport === 'capture') return captureProvider({directory: config.captureDir || ''}, clock)
  return config.provider === 'brevo' ? brevoProvider(config, request) : logProvider
}
