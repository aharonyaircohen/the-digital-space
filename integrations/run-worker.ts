import pg from 'pg'
import { readIntegrations } from './config.ts'
import { workOutbox } from './worker.ts'

async function run() {
  const {brevo} = readIntegrations()
  if (!process.env.DATABASE_URL || !['postgres:', 'postgresql:'].includes(new URL(process.env.DATABASE_URL).protocol)) {
    throw new Error('DATABASE_URL must point to PostgreSQL')
  }
  const pool = new pg.Pool({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000})
  try {
    const handled = await workOutbox(pool, brevo)
    console.log('Outbox rows handled:', handled)
  } finally {
    await pool.end()
  }
}
try {
  await run()
} catch {
  console.error('Outbox pass failed')
  process.exitCode = 1
}
