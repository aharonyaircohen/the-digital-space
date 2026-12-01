import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {
  heartbeatJob, heartbeatStaleMinutes, readJobHeartbeat, recordJobHeartbeat,
} from '../emails/job-heartbeat'

const payload = await getPayload({config})
const db = payload.db.pool

const {rows: columns} = await db.query<{column_name: string; data_type: string}>(
  `SELECT column_name, data_type FROM information_schema.columns
   WHERE table_schema='public' AND table_name='email_job_heartbeats' ORDER BY ordinal_position`)
assert.ok(columns.length > 0, 'email_job_heartbeats must exist after migrate')
assert.deepEqual(columns.map(column => column.column_name),
  ['job', 'started_at', 'finished_at', 'status', 'error_code', 'dry_run', 'templates', 'updated_at'])
assert.equal(columns.find(column => column.column_name === 'templates')?.data_type, 'jsonb')
for (const forbidden of ['recipient', 'email', 'address', 'subject', 'body', 'content']) {
  assert.equal(columns.some(column => column.column_name.includes(forbidden)), false)
}

await db.query('DELETE FROM email_job_heartbeats WHERE job=$1', [heartbeatJob])
assert.equal(await readJobHeartbeat(db), null)

const templates = {'7:welcome': {due: 2, sent: 1, failed: 1, unknown: 0, expired: 0, skipped: 0, released: 0}}
await recordJobHeartbeat(db, {
  status: 'ok',
  errorCode: null, dryRun: true, templates, durationMs: 2000,
})
const ok = await readJobHeartbeat(db)
assert.ok(ok)
assert.equal(ok.status, 'ok')
assert.equal(ok.dryRun, true)
assert.equal(ok.errorCode, null)
assert.deepEqual(ok.templates, templates)
assert.equal(ok.stale, false)
assert.match(ok.startedAt, /^\d{4}-\d{2}-\d{2}T/)
// Both instants come from the database clock: started_at is now() minus the stored duration.
const {rows: [{duration}]} = await db.query<{duration: number}>(
  `SELECT extract(epoch from (finished_at - started_at))::float8 AS duration
   FROM email_job_heartbeats WHERE job=$1`, [heartbeatJob])
assert.ok(Math.abs(duration - 2) < 1, 'started_at must be the database now() minus the 2s duration')
assert.equal(/@|subject|body|recipient|content|address/i.test(JSON.stringify(ok.templates)), false)

await recordJobHeartbeat(db, {
  status: 'failed',
  errorCode: 'CONFIG_INVALID', dryRun: true, templates: {}, durationMs: 1000,
})
const {rows: [{count}]} = await db.query<{count: number}>(
  'SELECT count(*)::int AS count FROM email_job_heartbeats')
assert.equal(count, 1)
const failed = await readJobHeartbeat(db)
assert.equal(failed?.status, 'failed')
assert.equal(failed?.errorCode, 'CONFIG_INVALID')
assert.equal(failed?.dryRun, true)
assert.deepEqual(failed?.templates, {})
assert.equal(failed?.stale, true)

const insertPast = (minutes: number) => db.query(`
  INSERT INTO email_job_heartbeats (job, started_at, finished_at, status, error_code, dry_run, templates, updated_at)
  VALUES ($1, now() - ($2::int + 1) * interval '1 minute', now() - $2::int * interval '1 minute', 'ok', NULL, true, '{}'::jsonb, now())
  ON CONFLICT (job) DO UPDATE SET started_at=EXCLUDED.started_at, finished_at=EXCLUDED.finished_at,
    status=EXCLUDED.status, error_code=NULL, dry_run=EXCLUDED.dry_run, templates=EXCLUDED.templates, updated_at=now()`,
[heartbeatJob, minutes])

await insertPast(heartbeatStaleMinutes + 1)
const old = await readJobHeartbeat(db)
assert.equal(old?.status, 'ok')
assert.equal(old?.stale, true)

await insertPast(1)
const fresh = await readJobHeartbeat(db)
assert.equal(fresh?.status, 'ok')
assert.equal(fresh?.stale, false)

await db.query('DELETE FROM email_job_heartbeats WHERE job=$1', [heartbeatJob])
console.log('PASS email job heartbeat table, single-row upsert, safe payload and database-clock staleness.')
