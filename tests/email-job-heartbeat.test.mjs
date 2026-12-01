import assert from 'node:assert/strict'
import test from 'node:test'
import {
  heartbeatIsHealthy, heartbeatIsStale, heartbeatParams, heartbeatStaleMinutes,
  lastRunFromRow, recordJobHeartbeat, sanitizeTemplates,
} from '../emails/job-heartbeat.ts'
import {
  emailJobBannerText, emailJobBannerVisible, emailJobStalePrefix,
} from '../admin/email-job-heartbeat.ts'
import {deepHealthOk} from '../ops/deep-health.ts'

const now = new Date('2026-12-01T12:00:00.000Z')
const freshRun = (overrides = {}) => ({
  status: 'ok', stale: false, finishedAt: '2026-12-01T11:59:00.000Z', ...overrides,
})
const healthy = {
  database: 'ok', migrated: true, outbox: {dead: 0, overdue: 0},
  emails: {unknown: 0, stuck: 0}, storage: 'ok',
}

test('heartbeat freshness uses the 15-minute window and treats missing or failed rows as stale', () => {
  assert.equal(heartbeatStaleMinutes, 15)
  assert.equal(heartbeatIsStale(null, now), true)
  assert.equal(heartbeatIsStale({status: 'ok', finished_at: new Date(now.getTime() - 14 * 60_000)}, now), false)
  assert.equal(heartbeatIsStale({status: 'ok', finished_at: new Date(now.getTime() - heartbeatStaleMinutes * 60_000)}, now), false)
  assert.equal(heartbeatIsStale({status: 'ok', finished_at: new Date(now.getTime() - heartbeatStaleMinutes * 60_000 - 1)}, now), true)
  assert.equal(heartbeatIsStale({status: 'failed', finished_at: new Date(now.getTime() - 60_000)}, now), true)

  assert.equal(heartbeatIsHealthy(null), false)
  assert.equal(heartbeatIsHealthy(freshRun()), true)
  assert.equal(heartbeatIsHealthy(freshRun({stale: true})), false)
  assert.equal(heartbeatIsHealthy(freshRun({status: 'failed'})), false)
})

test('lastRun reader marks stale from the supplied database clock and keeps only counters', () => {
  const row = {
    started_at: '2026-12-01T11:30:00.000Z', finished_at: '2026-12-01T11:31:00.000Z',
    status: 'ok', error_code: null, dry_run: true,
    templates: {'7:welcome': {due: 2, sent: 1, failed: 1, unknown: 0, expired: 0, skipped: 0, released: 0}},
    read_at: now,
  }
  const stale = lastRunFromRow(row)
  assert.equal(stale.stale, true)
  assert.equal(stale.status, 'ok')
  assert.deepEqual(stale.templates, row.templates)
  assert.equal(/@|recipient|subject|body|content|address/i.test(JSON.stringify(stale)), false)

  const fresh = lastRunFromRow({...row, finished_at: '2026-12-01T11:46:00.000Z'})
  assert.equal(fresh.stale, false)
})

test('email job banner shows the required Hebrew phrase when stale, failed or missing and hides when fresh', () => {
  const format = () => '01.12.2026, 12:00'
  assert.equal(emailJobStalePrefix, 'משימת המיילים לא רצה מאז')
  assert.equal(emailJobBannerVisible(null), true)
  assert.equal(emailJobBannerVisible(freshRun()), false)
  assert.equal(emailJobBannerVisible(freshRun({stale: true})), true)
  assert.equal(emailJobBannerVisible(freshRun({status: 'failed', stale: true})), true)

  assert.match(emailJobBannerText(null), /^משימת המיילים לא רצה מאז/)
  assert.match(emailJobBannerText(null), /אין ריצה רשומה/)
  assert.equal(emailJobBannerText(freshRun({stale: true}), format), 'משימת המיילים לא רצה מאז 01.12.2026, 12:00')
  assert.match(emailJobBannerText(freshRun({status: 'failed', stale: true}), format), /^משימת המיילים לא רצה מאז 01\.12\.2026, 12:00/)
  assert.match(emailJobBannerText(freshRun({status: 'failed', stale: true}), format), /הריצה האחרונה נכשלה/)
})

test('deep health is non-ok when lastRun is absent, stale or failed even if everything else is ok', () => {
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun()}), true)
  assert.equal(deepHealthOk({...healthy, lastRun: null}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun({stale: true})}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun({status: 'failed'})}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), outbox: {dead: 1, overdue: 0}}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), emails: {unknown: 1, stuck: 0}}), false)
})

test('heartbeat upsert carries counters only, never recipients or message content', async () => {
  const calls = []
  const db = {async query(text, values) { calls.push({text, values}); return {rows: []} }}
  const input = {
    startedAt: now, finishedAt: new Date(now.getTime() + 1000), status: 'ok', errorCode: null, dryRun: true,
    templates: {'7:welcome': {due: 1, sent: 1, failed: 0, unknown: 0, expired: 0, skipped: 0, released: 0}},
  }
  await recordJobHeartbeat(db, input)
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /INSERT INTO email_job_heartbeats/)
  assert.match(calls[0].text, /ON CONFLICT \(job\) DO UPDATE/)
  assert.deepEqual(Object.keys(input).sort(), ['dryRun', 'errorCode', 'finishedAt', 'startedAt', 'status', 'templates'])
  assert.deepEqual(heartbeatParams(input).slice(0, 6), ['outbox', now, input.finishedAt, 'ok', null, true])
  const serialized = JSON.stringify(calls[0].values)
  assert.equal(/@|recipient|subject|body|content|address|learner@/i.test(serialized), false)
})

test('template counters are whitelisted so extra recipient or content fields cannot be stored', () => {
  const unsafe = {'7:welcome': {
    due: 1, sent: 1, failed: 0, unknown: 0, expired: 0, skipped: 0, released: 0,
    recipient: 'learner@example.invalid', subject: 'private subject', body: 'private body',
  }}
  const safe = sanitizeTemplates(unsafe)
  assert.deepEqual(Object.keys(safe['7:welcome']).sort(),
    ['due', 'expired', 'failed', 'released', 'sent', 'skipped', 'unknown'])
  const serialized = JSON.stringify(safe)
  assert.equal(/@|recipient|subject|body|content|address/i.test(serialized), false)
})
