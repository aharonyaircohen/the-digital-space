import { inTransaction, type Pool } from '../database/transaction.ts'
import { captureProvider, readCaptureConfig } from './capture.ts'
import { emailPattern, senderSettings, type EmailConfig } from './config.ts'
import { brevoProvider, logProvider, policyCheckedProvider, type EmailProvider } from './provider.ts'
import { normalizedEmailOrigin, readEmailPolicy } from './policy.ts'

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
  courseSlug: string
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
  const policy = readEmailPolicy(env)
  const test = readTestSendConfig(env)
  if (env.EMAIL_SENDING_ENABLED !== 'false' || !test.enabled || test.extraRecipients.length !== 1) {
    throw new Error('Test sending requires general sending disabled and exactly one EMAIL_TEST_RECIPIENTS address')
  }
  const config: EmailConfig = {enabled: false, provider: 'log', allowlist: null, ...policy, testRecipient: test.extraRecipients[0], serverURL: normalizedEmailOrigin(env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL) || undefined}
  if (!config.serverURL || !/^https?:\/\//.test(config.serverURL)) throw new Error('SERVER_URL is required for test sending')
  const capture = readCaptureConfig(env)
  if (capture) return policyCheckedProvider(captureProvider(capture, clock), config)
  const provider = env.EMAIL_PROVIDER || 'log'
  if (provider !== 'log' && provider !== 'brevo') throw new Error('EMAIL_PROVIDER must be log or brevo')
  if (provider === 'log') return policyCheckedProvider(logProvider, config)
  const apiKey = env.BREVO_API_KEY
  if (!apiKey || !/^\S+$/.test(apiKey)) throw new Error('BREVO_API_KEY is required with EMAIL_PROVIDER=brevo')
  const {from, replyTo, warnings} = senderSettings(env)
  if (warnings.length) throw new Error('Email sender configuration is invalid')
  return brevoProvider({...config, provider: 'brevo', apiKey, from, ...(replyTo ? {replyTo} : {})}, request)
}

export function testSendStore(pool: Pool): TestSendStore {
  return {
    async loadTemplate(id) {
      const {rows} = await pool.query(
        `SELECT e.id, e.key, e.subject, e.body, e.cta_label, e.cta_url, e.course_id, c.title AS course_title, c.slug AS course_slug
         FROM course_emails e JOIN courses c ON c.id = e.course_id WHERE e.id = $1`,
        [id],
      )
      const row = rows[0]
      if (!row) return null
      return {
        id: Number(row.id), key: String(row.key), subject: String(row.subject), body: String(row.body),
        ctaLabel: row.cta_label == null ? null : String(row.cta_label),
        ctaUrl: row.cta_url == null ? null : String(row.cta_url),
        courseId: Number(row.course_id), courseTitle: String(row.course_title), courseSlug: String(row.course_slug),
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
  void env
  // The legacy Admin endpoint cannot deliver arbitrary CMS content. Use the singleton CLI.
  return opts.config.enabled
    ? {status: 403, message: 'Use the enrollment confirmation test CLI.'}
    : {status: 404, message: 'Not found.'}
}
