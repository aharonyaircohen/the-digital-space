import type { EmailConfig } from './config.ts'
import type { RenderedEmail } from './render.ts'

export type OutgoingEmail = RenderedEmail & {to: {email: string; name: string}; unsubscribeUrl: string; tags: string[]}
export type SendResult = {ok: true; messageId: string | null} | {ok: false; code: string; permanent: boolean}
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
            headers: {'List-Unsubscribe': `<${email.unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'},
          }),
          signal: AbortSignal.timeout(15_000),
        })
      } catch {
        return {ok: false, code: 'network_error', permanent: false}
      }
      if (response.ok) {
        const body = await response.json().catch(() => ({})) as {messageId?: unknown}
        return {ok: true, messageId: typeof body.messageId === 'string' ? body.messageId.slice(0, 200) : null}
      }
      const transient = response.status === 429 || response.status >= 500
      return {ok: false, code: 'http_' + response.status, permanent: !transient}
    },
  }
}

export function emailProvider(config: EmailConfig, request: typeof fetch = fetch): EmailProvider {
  return config.provider === 'brevo' ? brevoProvider(config, request) : logProvider
}
