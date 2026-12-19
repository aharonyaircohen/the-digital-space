import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {up, down} from '../migrations/20261208_160000_preview_drafts_permission'
import type {MigrateUpArgs, MigrateDownArgs} from '@payloadcms/db-postgres'

const database = new URL(process.env.DATABASE_URL!)
if (database.hostname !== '127.0.0.1' || database.pathname !== '/preview_migration_proof' || database.port !== process.env.PROOF_PG_PORT) {
  throw new Error('Owned empty preview migration proof only')
}
// Deliberate migration-owner test; runtime proofs use a separate restricted role.
const payload = await getPayload({config, disableOnInit:true})
const db = payload.db.pool
try {
  assert.equal((await db.query('SELECT count(*)::int AS n FROM survey_responses')).rows[0].n,0)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n,0)
  await db.query("INSERT INTO users(email,name,role,can_preview_drafts) VALUES ('preview-migration@example.invalid','Synthetic migration learner','learner',true)")
  const original = (await db.query("SELECT to_jsonb(u)-'can_preview_drafts' AS data FROM users u")).rows
  await down({db:payload.db.drizzle} as MigrateDownArgs)
  assert.equal((await db.query("SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='can_preview_drafts'")).rowCount,0)
  await up({db:payload.db.drizzle} as MigrateUpArgs)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE can_preview_drafts IS DISTINCT FROM false')).rows[0].n,0)
  assert.deepEqual((await db.query("SELECT to_jsonb(u)-'can_preview_drafts' AS data FROM users u")).rows,original)
  console.log('PASS isolated empty-response preview migration down/up, existing-user bytes retained and capability defaults false.')
} finally { await payload.destroy() }
