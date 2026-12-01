import { readGrowConfig, type GrowApprovalConfig } from '../grow/config.ts'
import pg from 'pg'
import { readEmailConfig } from '../emails/config.ts'
import { emailProvider } from '../emails/provider.ts'
import { workEmails } from '../emails/worker.ts'
import { recordJobHeartbeat, type HeartbeatTemplates } from '../emails/job-heartbeat.ts'
import { JobError, jobStep } from '../ops/job-error.ts'
import { runJob } from '../ops/job.ts'
import { readIntegrations, type BrevoConfig } from './config.ts'
import { workOutbox } from './worker.ts'

// Exported for unit testing the production heartbeat path.
export async function runWorker(
  pool: pg.Pool,
  brevo: BrevoConfig | undefined,
  approval: GrowApprovalConfig | undefined,
  emailConfigError: unknown,
  email: ReturnType<typeof readEmailConfig> | undefined,
): Promise<void> {
  const runStart = process.hrtime.bigint()
  let status: 'ok' | 'failed' = 'ok'
  let errorCode: string | null = null
  // Mutable summary so a failure partway through still records partial counters and dryRun.
  const summary = {templates: {} as HeartbeatTemplates, dryRun: true, heldAsUnknown: 0}
  try {
    await workOutbox(pool, brevo, undefined, approval)
    if (emailConfigError) throw new JobError('CONFIG_INVALID', 'config', emailConfigError)
    if (email?.enabled) {
      const provider = emailProvider(email)
      summary.dryRun = provider.dryRun
      await workEmails(pool, email, provider, new Date(), () => new Date(), {summary})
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
  // Invalid email settings must not block the outbox (Grow approvals, Brevo sync); report after it runs.
  let email: ReturnType<typeof readEmailConfig> | undefined
  let emailConfigError: unknown
  try { email = readEmailConfig() } catch (error) { emailConfigError = error }
  const {brevo, connectionString, approval} = await jobStep('config', () => {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString || !['postgres:', 'postgresql:'].includes(new URL(connectionString).protocol)) {
      throw new Error('DATABASE_URL must point to PostgreSQL')
    }
    return {...readIntegrations(), ...readGrowConfig(), connectionString}
  })
  const pool = new pg.Pool({connectionString, connectionTimeoutMillis: 5000})
  await runWorker(pool, brevo, approval, emailConfigError, email)
}

// Only run the job when this file is executed directly, not when imported for testing.
if (import.meta.main) {
  await runJob('outbox', run)
}