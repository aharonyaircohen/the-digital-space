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
  const startedAt = new Date()
  let status: 'ok' | 'failed' = 'ok'
  let errorCode: string | null = null
  let dryRun = true
  let templates: HeartbeatTemplates = {}
  try {
    await workOutbox(pool, brevo, undefined, approval)
    if (emailConfigError) throw new JobError('CONFIG_INVALID', 'config', emailConfigError)
    if (email?.enabled) {
      const summary = await workEmails(pool, email, emailProvider(email))
      dryRun = summary.dryRun
      templates = summary.templates
      // Template keys and counts only; never recipients or content.
      console.log(JSON.stringify({time: new Date().toISOString(), event: 'course_emails_run', dryRun: summary.dryRun, templates: summary.templates}))
    }
  } catch (error) {
    status = 'failed'
    errorCode = error instanceof JobError ? error.code : 'STEP_FAILED'
    throw error
  } finally {
    try {
      await recordJobHeartbeat(pool, {startedAt, finishedAt: new Date(), status, errorCode, dryRun, templates})
    } finally {
      await pool.end()
    }
  }
}
await runJob('outbox', run)
