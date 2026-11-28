import pg from 'pg'
import { runJob } from '../ops/job.ts'
import { readIntegrations } from './config.ts'
import { workOutbox } from './worker.ts'

async function run() {
  const {brevo} = readIntegrations()
  if (!process.env.DATABASE_URL || !['postgres:', 'postgresql:'].includes(new URL(process.env.DATABASE_URL).protocol)) {
    throw new Error('DATABASE_URL must point to PostgreSQL')
  }
  const pool = new pg.Pool({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000})
  try {
    await workOutbox(pool, brevo)
  } finally {
    await pool.end()
  }
}
await runJob('outbox', run)
