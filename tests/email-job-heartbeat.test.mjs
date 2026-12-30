import assert from 'node:assert/strict'
import test from 'node:test'
import {APIError} from 'payload'
import {
  heartbeatIsHealthy, heartbeatIsStale, heartbeatParams, heartbeatStaleMinutes,
  lastRunFromRow, recordJobHeartbeat, runWithHeartbeat, sanitizeTemplates,
} from '../emails/job-heartbeat.ts'
import {workEmails} from '../emails/worker.ts'
import {runWorker} from '../integrations/run-worker.ts'
import {JobError} from '../ops/job-error.ts'
import {
  emailJobBannerText, emailJobBannerVisible, emailJobCheckFailedText, emailJobRefreshIntervalMs,
  emailJobRefreshTimer, emailJobStalePrefix,
} from '../admin/email-job-heartbeat.ts'
import {emailJobHeartbeatEndpoints, requireEmailJobHeartbeatAdmin} from '../admin/email-job-heartbeat-endpoints.ts'
import {deepHealthOk, migrationLedgerStatus} from '../ops/deep-health.ts'

const now = new Date('2026-12-01T12:00:00.000Z')
const freshRun = (overrides = {}) => ({
  status: 'ok', stale: false, finishedAt: '2026-12-01T11:59:00.000Z', ...overrides,
})
const healthy = {
  database: 'ok', migrated: true, outbox: {dead: 0, overdue: 0},
  emails: {unknown: 0, stuck: 0}, storage: 'ok',
}
const counters = (overrides = {}) => ({due: 0, sent: 0, failed: 0, unknown: 0, expired: 0, skipped: 0, released: 0, ...overrides})
const recordingDb = calls => ({async query(text, values) { calls.push({text, values}); return {rows: []} }})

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

test('a skewed Node clock cannot make a finished run look fresh or stale: staleness uses the database read clock', () => {
  const row = {
    started_at: '2026-12-01T11:59:00.000Z', finished_at: '2026-12-01T11:59:30.000Z',
    status: 'ok', error_code: null, dry_run: false, templates: {},
    read_at: '2026-12-01T11:59:40.000Z', // now() returned by PostgreSQL when the row was read
  }
  const realNow = Date.now
  try {
    Date.now = () => { throw new Error('the Node clock must not decide freshness when read_at came from PostgreSQL') }
    assert.equal(lastRunFromRow(row).stale, false, 'finished 10 seconds before the database read is fresh')
    assert.equal(lastRunFromRow({...row, read_at: '2026-12-01T12:30:00.000Z'}).stale, true, 'the database clock decides the 15-minute window')
  } finally {
    Date.now = realNow
  }
})

test('email job banner shows the English status when stale, failed or missing and hides when fresh', () => {
  const format = () => '01.12.2026, 12:00'
  assert.equal(emailJobStalePrefix, 'Email job has not run since')
  assert.equal(emailJobBannerVisible({lastRun: null}), true)
  assert.equal(emailJobBannerVisible({lastRun: freshRun()}), false)
  assert.equal(emailJobBannerVisible({lastRun: freshRun({stale: true})}), true)
  assert.equal(emailJobBannerVisible({lastRun: freshRun({status: 'failed', stale: true})}), true)

  assert.equal(emailJobBannerText({lastRun: null}), 'No runs recorded')
  assert.match(emailJobBannerText({lastRun: null}), /No runs recorded/)
  assert.equal(emailJobBannerText({lastRun: freshRun({stale: true})}, format), 'Email job has not run since 01.12.2026, 12:00')
  assert.match(emailJobBannerText({lastRun: freshRun({status: 'failed', stale: true})}, format), /^Email job has not run since 01\.12\.2026, 12:00/)
  assert.match(emailJobBannerText({lastRun: freshRun({status: 'failed', stale: true})}, format), /Last run failed/)
})

test('a failed heartbeat request keeps a red LTR alert instead of hiding the warning', () => {
  const failed = {lastRun: null, requestFailed: true}
  assert.equal(emailJobBannerVisible(failed), true)
  assert.equal(emailJobBannerVisible({lastRun: freshRun(), requestFailed: true}), true,
    'an unreachable endpoint must not hide the warning')
  assert.equal(emailJobCheckFailedText, 'Email job status is unavailable')
  assert.equal(emailJobBannerText(failed), emailJobCheckFailedText)
  assert.equal(emailJobBannerText(failed), 'Email job status is unavailable')
  assert.match(emailJobBannerText(failed), /Email job status is unavailable/)
})

test('the banner re-checks the server-computed status every 60 seconds until it is cleared', t => {
  t.mock.timers.enable({apis: ['setInterval']})
  assert.equal(emailJobRefreshIntervalMs, 60_000)
  let refreshes = 0
  const stop = emailJobRefreshTimer(() => { refreshes++ })
  t.mock.timers.tick(59_999)
  assert.equal(refreshes, 0)
  t.mock.timers.tick(1)
  assert.equal(refreshes, 1)
  t.mock.timers.tick(120_000)
  assert.equal(refreshes, 3, 'an open dashboard keeps polling, so later staleness or failure is detected')
  stop()
  t.mock.timers.tick(300_000)
  assert.equal(refreshes, 3, 'the timer is cleared on unmount')
})

test('production deep health stays strict: no heartbeat, stale or failed heartbeat, or overdue outbox fails even when sending is disabled', () => {
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun()}), true)
  assert.equal(deepHealthOk({...healthy, lastRun: null}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun({stale: true})}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun({status: 'failed'})}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), outbox: {dead: 0, overdue: 1}}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), outbox: {dead: 1, overdue: 0}}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), emails: {unknown: 1, stuck: 0}}), false)
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), emails: {unknown: 0, stuck: 1}}), false)
})

test('staging deep health passes with no worker heartbeat and overdue outbox, but keeps every structural check', () => {
  const staging = {...healthy, lastRun: null, outbox: {dead: 0, overdue: 3}}
  assert.equal(deepHealthOk(staging, true), true)
  assert.equal(deepHealthOk({...staging, lastRun: freshRun({stale: true})}, true), true)
  assert.equal(deepHealthOk({...staging, staging: true}), true, 'the environment flag may also live on the state')

  assert.equal(deepHealthOk({...staging, database: 'unavailable'}, true), false)
  assert.equal(deepHealthOk({...staging, migrated: false}, true), false)
  assert.equal(deepHealthOk({...staging, storage: 'unavailable'}, true), false)
  assert.equal(deepHealthOk({...staging, outbox: null}, true), false)
  assert.equal(deepHealthOk({...staging, outbox: {dead: 1, overdue: 3}}, true), false)
  assert.equal(deepHealthOk({...staging, emails: null}, true), false)
  assert.equal(deepHealthOk({...staging, emails: {unknown: 1, stuck: 0}}, true), false)
  assert.equal(deepHealthOk({...staging, emails: {unknown: 0, stuck: 1}}, true), false)
  // Null outbox/emails because migrations were not current still fails: migrated is false here.
  assert.equal(deepHealthOk({...staging, migrated: false, outbox: null, emails: null}, true), false)
})

test('a failed deep-health query is degraded even on staging, unlike a successfully empty heartbeat', () => {
  const staging = {...healthy, lastRun: null, outbox: {dead: 0, overdue: 3}, queryFailed: false}
  assert.equal(deepHealthOk(staging, true), true, 'an empty heartbeat from a successful read is allowed on staging')
  assert.equal(deepHealthOk({...staging, queryFailed: true}, true), false,
    'a failed read must not be mistaken for an empty heartbeat on staging')
  assert.equal(deepHealthOk({...healthy, lastRun: freshRun(), queryFailed: true}), false,
    'a failed read degrades production too, even with a fresh heartbeat')
})

test('extra ledger names are reported but do not make required migrations unverified', () => {
  const required = ['20261201_090000_lesson_duration_seconds', '20261201_091500_email_job_heartbeats']
  const extra = '20261127_202207_add_course_space_brand_preset'
  assert.deepEqual(migrationLedgerStatus(required, required), {migrated: true, extras: []})
  assert.deepEqual(migrationLedgerStatus([...required, extra], required), {migrated: true, extras: [extra]})
  assert.deepEqual(migrationLedgerStatus([required[0], extra], required), {migrated: false, extras: [extra]})
})

test('heartbeat upsert stamps both instants from the database clock and carries counters only', async () => {
  const calls = []
  const input = {
    durationMs: 4_250, status: 'ok', errorCode: null, dryRun: true,
    templates: {'7:welcome': counters({due: 1, sent: 1})},
  }
  await recordJobHeartbeat(recordingDb(calls), input)
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /INSERT INTO email_job_heartbeats/)
  assert.match(calls[0].text, /ON CONFLICT \(job\) DO UPDATE/)
  // finished_at is PostgreSQL now() and started_at is that same database instant minus the
  // measured process duration: no bound JavaScript Date can move the stored run forward or back.
  assert.match(calls[0].text, /VALUES \(\$1, now\(\) - make_interval\(secs => \$2::double precision \/ 1000\), now\(\), \$3/)
  assert.equal(calls[0].text.includes('$7'), false, 'there is no seventh bound value for a timestamp')
  assert.equal(calls[0].values.some(value => value instanceof Date), false)
  assert.deepEqual(Object.keys(input).sort(), ['dryRun', 'durationMs', 'errorCode', 'status', 'templates'])
  assert.deepEqual(heartbeatParams(input).slice(0, 5), ['outbox', 4250, 'ok', null, true])
  const serialized = JSON.stringify(calls[0].values)
  assert.equal(/@|recipient|subject|body|content|address|learner@/i.test(serialized), false)
})

test('ON CONFLICT UPDATE uses EXCLUDED.started_at/finished_at and never references duration_ms column', async () => {
  const calls = []
  await recordJobHeartbeat(recordingDb(calls), {durationMs: 1, status: 'ok', errorCode: null, dryRun: true, templates: {}})
  const sql = calls[0].text
  assert.match(sql, /ON CONFLICT \(job\) DO UPDATE/)
  assert.match(sql, /started_at = EXCLUDED\.started_at/)
  assert.match(sql, /finished_at = EXCLUDED\.finished_at/)
  assert.equal(sql.includes('EXCLUDED.duration_ms'), false, 'UPDATE must not reference duration_ms column')
  // VALUES uses $2 for the durationMs parameter (bound at runtime), not a column name
  assert.match(sql, /VALUES \(.+now\(\) - make_interval\(secs => \$2::double precision \/ 1000\)/)
})

test('a run that resolves records one ok heartbeat row with the counters it finished with', async () => {
  const calls = []
  const state = {dryRun: false, templates: {'3:welcome': counters({due: 2, sent: 1})}}
  await runWithHeartbeat(recordingDb(calls), state, async () => { state.templates['3:welcome'].sent++ })
  assert.equal(calls.length, 1)
  const [, durationMs, status, errorCode, dryRun, templates] = calls[0].values
  assert.equal(typeof durationMs, 'number')
  assert.equal(status, 'ok')
  assert.equal(errorCode, null)
  assert.equal(dryRun, false)
  assert.equal(JSON.parse(templates)['3:welcome'].sent, 2)
})

test('a failed run still writes one failed row, keeping the JobError code', async () => {
  const calls = []
  const state = {dryRun: true, templates: {}}
  await assert.rejects(
    runWithHeartbeat(recordingDb(calls), state, async () => { throw new JobError('CONFIG_INVALID', 'config') }),
    /CONFIG_INVALID/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].values[2], 'failed')
  assert.equal(calls[0].values[3], 'CONFIG_INVALID')
})

// The worker used to parse these configs in run(), before the pool existed: a malformed config
// then exited with no failed heartbeat, leaving a previous ok row green until it expired.
const configFailurePool = () => {
  const calls = []
  let ends = 0
  return {
    calls,
    get ends() { return ends },
    async query(text, values) { calls.push({text, values}); return {rows: []} },
    async end() { ends++ },
  }
}

async function assertConfigFailureRecorded(readers) {
  const pool = configFailurePool()
  await assert.rejects(runWorker(pool, undefined, undefined, readers), error => {
    assert.equal(error.code, 'CONFIG_INVALID', 'a config throw keeps its JobError code')
    assert.equal(error.step, 'config')
    return true
  })
  assert.equal(pool.calls.length, 1, 'config fails before any outbox or email work query')
  assert.match(pool.calls[0].text, /INSERT INTO email_job_heartbeats/)
  const [, durationMs, status, errorCode, dryRun, templates] = pool.calls[0].values
  assert.equal(typeof durationMs, 'number')
  assert.equal(status, 'failed')
  assert.equal(errorCode, 'CONFIG_INVALID')
  assert.equal(dryRun, true)
  assert.deepEqual(JSON.parse(templates), {})
  assert.equal(pool.ends, 1, 'the pool closes after the failed heartbeat is recorded')
}

test('a malformed integrations config records one failed CONFIG_INVALID heartbeat', async () => {
  await assertConfigFailureRecorded({
    integrations() { throw new Error('BREVO_EVENT_LISTS must map event types to operational and marketing list ID arrays') },
    grow: () => ({enabled: false, approval: undefined}),
  })
})

test('a malformed Grow config records one failed CONFIG_INVALID heartbeat', async () => {
  await assertConfigFailureRecorded({
    integrations: () => ({webhookSecret: undefined, brevo: undefined}),
    grow() { throw new Error('Invalid GROW_API_BASE') },
  })
})

// A live (Brevo) run that dies after some work: the heartbeat must record dryRun=false and the
// counters reached so far, and must still write exactly one failed row.
test('a failed live email run records dryRun=false, its partial counters and one failed row', async () => {
  const queries = []
  let heartbeat
  const template = {
    id: 7, course_id: 3, key: 'enrollment-confirmation', course_slug: 'chronic-dehydration', trigger: 'enrollment', send_at: null, send_until: null,
    not_before: null, subject: 'בדיקה', body: 'תוכן', cta_label: null, cta_url: null, course_title: 'קורס',
  }
  const candidate = {
    user_id: 7, created_at: new Date(Date.now() - 3_600_000),
    email: 'learner@example.invalid', name: 'דנה', send_id: null,
  }
  const pool = {
    async query(text, values) {
      const sql = String(text)
      queries.push(sql)
      if (sql.includes('email_job_heartbeats')) { heartbeat = {values}; return {rows: []} }
      if (sql.includes('INSERT INTO email_sends(course_email_id')) throw new Error('provider exploded')
      if (sql.includes("last_error='interrupted'") || sql.includes("last_error='resend_window_passed'")) return {rows: [], rowCount: 0}
      if (sql.includes('FROM course_emails t JOIN courses c')) return {rows: [template]}
      if (sql.includes('FROM enrollments e JOIN users u')) return {rows: [candidate]}
      assert.fail('unexpected query: ' + sql.slice(0, 80))
    },
  }
  const liveEmail = {
    enabled: true, provider: 'brevo', apiKey: 'k', from: {email: 'course@example.invalid', name: 'Test'},
    allowedTypes: ['enrollment-confirmation'], enrollmentCutoff: new Date(0), allowlist: null, linkSecret: 's'.repeat(32), serverURL: 'https://x.invalid',
  }
  // Mutable summary that workEmails will fill as it goes; a throw leaves partial counters and dryRun.
  const summary = {templates: {}, dryRun: true, heldAsUnknown: 0}
  const provider = {name: 'brevo', dryRun: false, async send() { throw new Error('provider exploded') }}
  await assert.rejects(
    runWithHeartbeat(pool, summary, () => workEmails(pool, liveEmail, provider, new Date(), () => new Date(), {summary})),
    /provider exploded/)
  assert.ok(heartbeat, 'the failed run still writes a heartbeat row')
  assert.equal(queries.filter(sql => sql.includes('email_job_heartbeats')).length, 1, 'exactly one upsert')
  const [, durationMs, status, errorCode, dryRun, templates] = heartbeat.values
  assert.equal(typeof durationMs, 'number')
  assert.equal(status, 'failed')
  assert.equal(errorCode, 'STEP_FAILED')
  assert.equal(dryRun, false, 'a failed live run must not claim dryRun=true')
  const counts = JSON.parse(templates)['3:enrollment-confirmation']
  assert.equal(counts.due, 1, 'the counter accumulated before the failure is preserved')
  assert.equal(summary.dryRun, false)
  assert.equal(summary.templates['3:enrollment-confirmation'].due, 1)
})

test('the heartbeat endpoint requires an enabled admin before it touches the database', async () => {
  assert.throws(() => requireEmailJobHeartbeatAdmin(null), APIError)
  assert.throws(() => requireEmailJobHeartbeatAdmin({role: 'learner'}), /You do not have permission to perform this action/)
  assert.throws(() => requireEmailJobHeartbeatAdmin({role: 'admin', disabled: true}), /You do not have permission to perform this action/)
  assert.doesNotThrow(() => requireEmailJobHeartbeatAdmin({role: 'admin', disabled: false}))

  const handler = emailJobHeartbeatEndpoints.find(endpoint => endpoint.path === '/email-job-heartbeat').handler
  const guarded = {payload: {db: {pool: {async query() { assert.fail('a rejected request must never reach the database') }}}}}
  await assert.rejects(handler({...guarded, user: {role: 'admin', disabled: true}}), APIError)
  const allowed = await handler({...guarded, user: {role: 'admin', disabled: false},
    payload: {db: {pool: {async query() { return {rows: []} }}}}})
  assert.equal(allowed.status, 200)
  assert.deepEqual(await allowed.json(), {lastRun: null})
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
