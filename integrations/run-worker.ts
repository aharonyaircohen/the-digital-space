import { readGrowConfig } from '../grow/config.ts'
import pg from 'pg'
import { jobStep } from '../ops/job-error.ts'
import { runJob } from '../ops/job.ts'
import { readIntegrations } from './config.ts'
import { workOutbox } from './worker.ts'

async function run() {
  const {brevo, connectionString, approval} = await jobStep('config', () => {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString || !['postgres:', 'postgresql:'].includes(new URL(connectionString).protocol)) {
      throw new Error('DATABASE_URL must point to PostgreSQL')
    }
    return {...readIntegrations(), ...readGrowConfig(), connectionString}
  })
  const pool = new pg.Pool({connectionString, connectionTimeoutMillis: 5000})
  try {
    await workOutbox(pool, brevo, undefined, approval)
  } finally {
    await pool.end()
  }
}
await runJob('outbox', run)
