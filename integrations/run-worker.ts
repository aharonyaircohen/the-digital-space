import { readGrowConfig } from '../grow/config.ts'
import pg from 'pg'
import { readEmailConfig } from '../emails/config.ts'
import { emailProvider } from '../emails/provider.ts'
import { workEmails } from '../emails/worker.ts'
import { recordJobHeartbeat, type HeartbeatTemplates } from '../emails/job-heartbeat.ts'
import { JobError, jobStep } from '../ops/job-error.ts'
import { runJob } from '../ops/job.ts'
import { readIntegrations } from './config.ts'
import { workOutbox } from './worker.ts'

type WorkerReaders = {
  integrations?: () => ReturnType<typeof readIntegrations>
  grow?: () => ReturnType<typeof readGrowConfig>
}

// Exported for unit testing the production heartbeat path.
export async function runWorker(
  pool: pg.Pool,
  emailConfigError: unknown,
  email: ReturnType<typeof readEmailConfig> | undefined,
  readers: WorkerReaders = {},
  clock: () => Date = () => new Date(),
  // Additive flag: the CLI sets it only for a nonempty EMAIL_TRANSPORT. Legacy email config
  // errors keep their original behavior and are still reported after workOutbox.
  failBeforeOutbox = false,
): Promise<void> {
  const runStart = process.hrtime.bigint()
  let status: 'ok' | 'failed' = 'ok'
  let errorCode: string | null = null
  // Mutable summary so a failure partway through still records partial counters and dryRun.
  const summary = {templates: {} as HeartbeatTemplates, dryRun: true, heldAsUnknown: 0}
  try {
    // A capture-specific config error (nonempty EMAIL_TRANSPORT) fails before any reader or
    // outbox work, but still records CONFIG_INVALID in the heartbeat below.
    if (failBeforeOutbox && emailConfigError) throw new JobError('CONFIG_INVALID', 'config', emailConfigError)
    // Config parsing happens after the pool exists so a malformed config still records a failed
    // heartbeat instead of leaving the last successful run looking green until it expires.
    const {brevo, approval} = await jobStep('config', () => {
      const {brevo} = (readers.integrations ?? readIntegrations)()
      const {approval} = (readers.grow ?? readGrowConfig)()
      return {brevo, approval}
    })
    await workOutbox(pool, brevo, undefined, approval)
    // Original behavior: an ordinary email config error is reported after the outbox has run.
    if (emailConfigError) throw new JobError('CONFIG_INVALID', 'config', emailConfigError)
    if (email?.enabled) {
      const provider = emailProvider(email, undefined, clock)
      summary.dryRun = provider.dryRun
      await workEmails(pool, email, provider, new Date(), clock, {summary})
      // Template keys and counts only; never recipients or content.
      console.log(JSON.stringify({time: new Date().toISOString(), event: 'course_emails_run', dryRun: summary.dryRun, templates: summary.templates}))
    }
  } catch (error) {
    status = 'failed'
    errorCode = error instanceof JobError ? error.code : 'STEP_FAILED'
    throw error
  } finally {
    const durationMs = Number(process.hrtime.bigint() - runStart) / 1_000_000
    try {
      await recordJobHeartbeat(pool, {status, errorCode, dryRun: summary.dryRun, templates: summary.templates, durationMs})
    } finally {
      await pool.end()
    }
  }
}

async function run() {
  // Only an explicit, nonempty capture transport fails before the outbox. Other email config
  // errors keep the original after-outbox behavior (Grow approvals and Brevo sync still run).
  let email: ReturnType<typeof readEmailConfig> | undefined
  let emailConfigError: unknown
  try { email = readEmailConfig() } catch (error) { emailConfigError = error }
  const transport = process.env.EMAIL_TRANSPORT
  const failBeforeOutbox = emailConfigError !== undefined && transport !== undefined && transport !== ''
  // Without a usable PostgreSQL URL no heartbeat can be written, so this stays outside the
  // heartbeat boundary (runWorker) and is reported by runJob instead.
  const connectionString = await jobStep('config', () => {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString || !['postgres:', 'postgresql:'].includes(new URL(connectionString).protocol)) {
      throw new Error('DATABASE_URL must point to PostgreSQL')
    }
    return connectionString
  })
  const pool = new pg.Pool({connectionString, connectionTimeoutMillis: 5000})
  await runWorker(pool, emailConfigError, email, {}, undefined, failBeforeOutbox)
}

// Only run the job when this file is executed directly, not when imported for testing.
if (import.meta.main) {
  await runJob('outbox', run)
}