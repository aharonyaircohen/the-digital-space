import { randomUUID } from 'node:crypto'
import { inTransaction, type Pool } from '../database/transaction.ts'
import { captureProvider, readCaptureConfig } from './capture.ts'
import { emailPattern, senderSettings, type EmailConfig } from './config.ts'
import { courseUrl } from './links.ts'
import { brevoProvider, logProvider, type EmailProvider, type OutgoingEmail } from './provider.ts'
import { fill, renderEmail, safeUrl, sampleVars, type EmailVars } from './render.ts'

export type TestSendConfig = {enabled: boolean; extraRecipients: string[]}

// Independent of EMAIL_SENDING_ENABLED. Unset or false means the test-send route is 404.
export function readTestSendConfig(env: Record<string, string | undefined> = process.env): TestSendConfig {
  const flag = env.EMAIL_TEST_SEND_ENABLED || 'false'
  if (flag !== 'true' && flag !== 'false') throw new Error('EMAIL_TEST_SEND_ENABLED must be true or false')
  // The admin preview calls this too: with the flag off, bad recipients must not break the page or turn a 404 into an error.
  if (flag === 'false') return {enabled: false, extraRecipients: []}
  const extraRecipients = env.EMAIL_TEST_RECIPIENTS?.trim()
    ? env.EMAIL_TEST_RECIPIENTS.split(',').map(item => item.trim().toLowerCase()).filter(Boolean)
    : []
  if (extraRecipients.some(item => !emailPattern.test(item))) {
    throw new Error('EMAIL_TEST_RECIPIENTS must be comma-separated email addresses')
  }
  return {enabled: true, extraRecipients}
}

export const testSendSubjectPrefix = '[ניסיון] '
export const testSendRateLimit = {max: 5, windowMs: 10 * 60 * 1000}
export const testSendUnresolvedAfterMs = 5 * 60 * 1000
export const testSendFailedMessage = 'השליחה נכשלה. אפשר לנסות שוב.'
export const testSendUnknownMessage = 'לא ברור אם המייל נשלח (תקלת תקשורת). בדקו את תיבת הדואר לפני שמנסים שוב.'

function surveyPreviewStage(key: string): 'before' | 'after' | null {
  if (key === 'opening-survey') return 'before'
  if (key === 'closing-survey') return 'after'
  return null
}

function testSendCtaUrl(ctaUrl: string | null, vars: EmailVars, stage: 'before' | 'after' | null, origin: string) {
  const trimmed = ctaUrl?.trim()
  if (!trimmed || !stage) return ctaUrl
  const resolved = safeUrl(fill(trimmed, vars))
  if (!resolved) return ctaUrl
  const url = new URL(resolved)
  if (url.origin !== origin) return ctaUrl
  if (!/^\/learn\/[1-9]\d{0,9}\/survey$/.test(url.pathname)) return ctaUrl
  if (url.search || url.hash) return ctaUrl
  url.searchParams.set('preview', stage)
  return url.href
}

export type TestSendStoredStatus = 'pending' | 'sent' | 'failed' | 'unknown'
export type TestSendDisplayStatus = TestSendStoredStatus | 'unresolved'

// A pending row whose send never finalized is shown as unresolved; this is read-time display only,
// never written to the database. Invalid dates stay pending.
export function testSendDisplayStatus(status: TestSendStoredStatus, createdAt: string | Date, now: Date = new Date()): TestSendDisplayStatus {
  if (status !== 'pending') return status
  const started = createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt)
  if (!Number.isFinite(started)) return status
  return now.getTime() - started >= testSendUnresolvedAfterMs ? 'unresolved' : 'pending'
}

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

export type TestSendAttempt = {templateId: number; adminId: number; recipient: string}
export type TestSendStore = {
  loadTemplate(id: number): Promise<TestSendTemplate | null>
  // Reserves one counted attempt before the provider call; null means the admin is rate limited.
  reserveAttempt(attempt: TestSendAttempt): Promise<number | null>
  finalizeAttempt(id: number, status: TestSendStoredStatus, providerMessageId: string | null): Promise<void>
}

// One fixed advisory-lock namespace shared by every instance, keyed by admin id.
const testSendLockNamespace = 20261130

export function allowedTestRecipients(adminEmail: string, extraRecipients: string[]) {
  const own = adminEmail.trim().toLowerCase()
  const list = [...(emailPattern.test(own) ? [own] : []), ...extraRecipients.map(item => item.trim().toLowerCase()).filter(Boolean)]
  return [...new Set(list.filter(item => emailPattern.test(item)))]
}

export function isAllowedTestRecipient(to: string, adminEmail: string, extraRecipients: string[]) {
  return allowedTestRecipients(adminEmail, extraRecipients).includes(to.trim().toLowerCase())
}

// Builds the provider for a test send without requiring EMAIL_SENDING_ENABLED.
export function testSendProvider(env: Record<string, string | undefined> = process.env, request: typeof fetch = fetch,
  clock: () => Date = () => new Date()): EmailProvider {
  // Test-send bypasses EMAIL_SENDING_ENABLED but shares capture validation and clock injection.
  const capture = readCaptureConfig(env)
  if (capture) return captureProvider(capture, clock)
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

export function testSendStore(pool: Pool): TestSendStore {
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
    async reserveAttempt(attempt) {
      // The lock serializes concurrent requests for this admin, so the count and the reservation
      // commit together before any provider call. Every attempt gets a row from the start.
      return inTransaction(pool, async connection => {
        await connection.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [testSendLockNamespace, attempt.adminId])
        const {rows: counted} = await connection.query<{n: number}>(
          `SELECT count(*)::int AS n FROM email_test_sends
           WHERE admin_id=$1 AND created_at > now() - ($2 * interval '1 millisecond')`,
          [attempt.adminId, testSendRateLimit.windowMs],
        )
        if (Number(counted[0]?.n ?? 0) >= testSendRateLimit.max) return null
        const {rows: inserted} = await connection.query<{id: number}>(
          `INSERT INTO email_test_sends (course_email_id, admin_id, recipient, status, updated_at, created_at)
           VALUES ($1, $2, $3, 'pending', now(), now()) RETURNING id`,
          [attempt.templateId, attempt.adminId, attempt.recipient],
        )
        return Number(inserted[0].id)
      })
    },
    async finalizeAttempt(id, status, providerMessageId) {
      await pool.query(
        `UPDATE email_test_sends SET status=$2, provider_message_id=$3, updated_at=now() WHERE id=$1`,
        [id, status, providerMessageId],
      )
    },
  }
}

export async function sendTestEmail(opts: {
  config: TestSendConfig
  store: TestSendStore
  provider: EmailProvider
  input: TestSendInput
}, env: Record<string, string | undefined> = process.env): Promise<TestSendResult> {
  if (!opts.config.enabled) return {status: 404, message: 'לא נמצא.'}
  const recipient = opts.input.to.trim().toLowerCase()
  if (!emailPattern.test(recipient) || !Number.isInteger(opts.input.templateId) || opts.input.templateId < 1) {
    return {status: 400, message: 'הבקשה אינה תקינה.'}
  }
  if (!isAllowedTestRecipient(recipient, opts.input.admin.email, opts.config.extraRecipients)) {
    return {status: 403, message: 'אין הרשאה לפעולה זו.'}
  }
  let server: URL
  try {
    server = new URL((env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL || '').replace(/\/+$/, ''))
    if (!['http:', 'https:'].includes(server.protocol) || server.href !== server.origin + '/') {
      return {status: 503, message: 'שליחת הניסיון אינה מוגדרת כרגע.'}
    }
  } catch {
    return {status: 503, message: 'שליחת הניסיון אינה מוגדרת כרגע.'}
  }
  const template = await opts.store.loadTemplate(opts.input.templateId)
  if (!template) return {status: 400, message: 'הבקשה אינה תקינה.'}
  const vars = {
    ...sampleVars(template.courseTitle),
    courseUrl: courseUrl(server.origin, template.courseId),
    unsubscribeUrl: new URL('/emails/unsubscribe', server).href,
  }
  const rendered = renderEmail({
    subject: testSendSubjectPrefix + template.subject,
    body: template.body,
    ctaLabel: template.ctaLabel,
    ctaUrl: testSendCtaUrl(template.ctaUrl, vars, surveyPreviewStage(template.key), server.origin),
  }, vars)
  const email: OutgoingEmail = {
    ...rendered,
    to: {email: recipient, name: opts.input.admin.name?.trim() || opts.input.admin.email},
    unsubscribeUrl: vars.unsubscribeUrl,
    tags: ['email-test', 'course-' + template.courseId, template.key],
    idempotencyKey: randomUUID(), templateKey: template.key,
  }
  // Reserve before the provider call: concurrent sends cannot both pass the limit. Every attempt
  // counts, whether it ends sent, failed (clear rejection) or unknown (ambiguous or thrown).
  const attemptId = await opts.store.reserveAttempt({
    templateId: template.id, adminId: opts.input.admin.id, recipient,
  })
  if (attemptId === null) {
    return {status: 429, message: 'אפשר לשלוח עד 5 ניסיונות ב־10 דקות. נסו שוב בעוד כמה דקות.'}
  }
  let result
  try {
    result = await opts.provider.send(email)
  } catch {
    // The provider may have sent it before throwing: only a clear rejection is a failure.
    await opts.store.finalizeAttempt(attemptId, 'unknown', null)
    return {status: 502, message: testSendUnknownMessage}
  }
  if (!result.ok) {
    const rejected = result.outcome === 'rejected'
    await opts.store.finalizeAttempt(attemptId, rejected ? 'failed' : 'unknown', null)
    return {status: 502, message: rejected ? testSendFailedMessage : testSendUnknownMessage}
  }
  await opts.store.finalizeAttempt(attemptId, 'sent', result.messageId)
  return {
    status: 200,
    message: opts.provider.dryRun ? 'נשלח (סימולציה)' : 'נשלח',
    providerMessageId: result.messageId,
  }
}
