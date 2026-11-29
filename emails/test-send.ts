import { randomUUID } from 'node:crypto'
import { emailPattern, senderSettings, type EmailConfig } from './config.ts'
import { brevoProvider, logProvider, type EmailProvider, type OutgoingEmail } from './provider.ts'
import { renderEmail, sampleVars } from './render.ts'

export type TestSendConfig = {enabled: boolean; extraRecipients: string[]}

// Independent of EMAIL_SENDING_ENABLED. Unset or false means the test-send route is 404.
export function readTestSendConfig(env: Record<string, string | undefined> = process.env): TestSendConfig {
  const flag = env.EMAIL_TEST_SEND_ENABLED || 'false'
  if (flag !== 'true' && flag !== 'false') throw new Error('EMAIL_TEST_SEND_ENABLED must be true or false')
  const extraRecipients = env.EMAIL_TEST_RECIPIENTS?.trim()
    ? env.EMAIL_TEST_RECIPIENTS.split(',').map(item => item.trim().toLowerCase()).filter(Boolean)
    : []
  if (extraRecipients.some(item => !emailPattern.test(item))) {
    throw new Error('EMAIL_TEST_RECIPIENTS must be comma-separated email addresses')
  }
  return {enabled: flag === 'true', extraRecipients}
}

export const testSendSubjectPrefix = '[ניסיון] '
export const testSendRateLimit = {max: 5, windowMs: 10 * 60 * 1000}

export type TestSendAdmin = {id: number; email: string; name?: string | null}
export type TestSendInput = {templateId: number; to: string; admin: TestSendAdmin}
export type TestSendMessage = 'נשלח' | 'נשלח (סימולציה)'
export type TestSendResult =
  | {status: 200; message: TestSendMessage; providerMessageId: string | null}
  | {status: 400 | 403 | 404 | 429 | 502 | 503; message: string}

export type TestSendTemplate = {
  id: number
  key: string
  subject: string
  body: string
  ctaLabel: string | null
  ctaUrl: string | null
  courseId: number
  courseTitle: string
}

export type TestSendStore = {
  loadTemplate(id: number): Promise<TestSendTemplate | null>
  countRecentByAdmin(adminId: number, since: Date): Promise<number>
  insertAudit(row: {templateId: number; adminId: number; recipient: string; providerMessageId: string | null}): Promise<void>
}

type Queryable = {query: (text: string, values?: unknown[]) => Promise<{rows: Array<Record<string, unknown>>}>}

export function allowedTestRecipients(adminEmail: string, extraRecipients: string[]) {
  const own = adminEmail.trim().toLowerCase()
  const list = [...(emailPattern.test(own) ? [own] : []), ...extraRecipients.map(item => item.trim().toLowerCase()).filter(Boolean)]
  return [...new Set(list.filter(item => emailPattern.test(item)))]
}

export function isAllowedTestRecipient(to: string, adminEmail: string, extraRecipients: string[]) {
  return allowedTestRecipients(adminEmail, extraRecipients).includes(to.trim().toLowerCase())
}

// Builds the provider for a test send without requiring EMAIL_SENDING_ENABLED.
export function testSendProvider(env: Record<string, string | undefined> = process.env, request: typeof fetch = fetch): EmailProvider {
  const provider = (env.EMAIL_PROVIDER || 'log') as EmailConfig['provider']
  if (provider !== 'log' && provider !== 'brevo') throw new Error('EMAIL_PROVIDER must be log or brevo')
  if (provider === 'log') return logProvider
  const apiKey = env.BREVO_API_KEY || undefined
  if (!apiKey || !/^\S+$/.test(apiKey)) throw new Error('BREVO_API_KEY is required with EMAIL_PROVIDER=brevo')
  const {from, replyTo} = senderSettings(env)
  if (!emailPattern.test(from.email)) throw new Error('EMAIL_FROM_ADDRESS must be an email address')
  if (replyTo && !emailPattern.test(replyTo)) throw new Error('EMAIL_REPLY_TO must be an email address')
  return brevoProvider({enabled: true, provider: 'brevo', allowlist: null, apiKey, from, ...(replyTo ? {replyTo} : {})}, request)
}

export function testSendStore(pool: Queryable): TestSendStore {
  return {
    async loadTemplate(id) {
      const {rows} = await pool.query(
        `SELECT e.id, e.key, e.subject, e.body, e.cta_label, e.cta_url, e.course_id, c.title AS course_title
         FROM course_emails e JOIN courses c ON c.id = e.course_id WHERE e.id = $1`,
        [id],
      )
      const row = rows[0]
      if (!row) return null
      return {
        id: Number(row.id), key: String(row.key), subject: String(row.subject), body: String(row.body),
        ctaLabel: row.cta_label == null ? null : String(row.cta_label),
        ctaUrl: row.cta_url == null ? null : String(row.cta_url),
        courseId: Number(row.course_id), courseTitle: String(row.course_title),
      }
    },
    async countRecentByAdmin(adminId, since) {
      const {rows} = await pool.query(
        'SELECT count(*)::int AS n FROM email_test_sends WHERE admin_id = $1 AND created_at > $2',
        [adminId, since],
      )
      return Number(rows[0]?.n ?? 0)
    },
    async insertAudit(row) {
      await pool.query(
        `INSERT INTO email_test_sends (course_email_id, admin_id, recipient, provider_message_id, updated_at, created_at)
         VALUES ($1, $2, $3, $4, now(), now())`,
        [row.templateId, row.adminId, row.recipient, row.providerMessageId],
      )
    },
  }
}

export async function sendTestEmail(opts: {
  config: TestSendConfig
  store: TestSendStore
  provider: EmailProvider
  input: TestSendInput
  now?: Date
}): Promise<TestSendResult> {
  if (!opts.config.enabled) return {status: 404, message: 'לא נמצא.'}
  const recipient = opts.input.to.trim().toLowerCase()
  if (!emailPattern.test(recipient) || !Number.isInteger(opts.input.templateId) || opts.input.templateId < 1) {
    return {status: 400, message: 'הבקשה אינה תקינה.'}
  }
  if (!isAllowedTestRecipient(recipient, opts.input.admin.email, opts.config.extraRecipients)) {
    return {status: 403, message: 'אין הרשאה לפעולה זו.'}
  }
  const template = await opts.store.loadTemplate(opts.input.templateId)
  if (!template) return {status: 400, message: 'הבקשה אינה תקינה.'}
  const now = opts.now ?? new Date()
  const recent = await opts.store.countRecentByAdmin(opts.input.admin.id, new Date(now.getTime() - testSendRateLimit.windowMs))
  if (recent >= testSendRateLimit.max) {
    return {status: 429, message: 'אפשר לשלוח עד 5 ניסיונות ב־10 דקות. נסו שוב בעוד כמה דקות.'}
  }
  const vars = sampleVars(template.courseTitle)
  const rendered = renderEmail({
    subject: testSendSubjectPrefix + template.subject,
    body: template.body,
    ctaLabel: template.ctaLabel,
    ctaUrl: template.ctaUrl,
  }, vars)
  const email: OutgoingEmail = {
    ...rendered,
    to: {email: recipient, name: opts.input.admin.name?.trim() || opts.input.admin.email},
    unsubscribeUrl: vars.unsubscribeUrl,
    tags: ['email-test', 'course-' + template.courseId, template.key],
    idempotencyKey: randomUUID(),
  }
  const result = await opts.provider.send(email)
  if (!result.ok) return {status: 502, message: 'השליחה נכשלה. אפשר לנסות שוב.'}
  await opts.store.insertAudit({
    templateId: template.id, adminId: opts.input.admin.id, recipient, providerMessageId: result.messageId,
  })
  return {
    status: 200,
    message: opts.provider.dryRun ? 'נשלח (סימולציה)' : 'נשלח',
    providerMessageId: result.messageId,
  }
}
