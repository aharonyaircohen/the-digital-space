import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {deliveryRanks, deliveryStatus, parseBrevoEvents, shouldApplyDelivery} from '../emails/brevo-events.ts'
import {matchesBrevoWebhookToken, readBrevoWebhookConfig} from '../emails/brevo-webhook-config.ts'
import {applyBrevoEvent, handleBrevoWebhook} from '../emails/brevo-webhook.ts'

const token = 'synthetic-brevo-token-'.padEnd(64, 'x')
const fixture = {event: 'hardBounce', email: 's5-user@example.invalid', 'message-id': '<fake-s5@example.invalid>',
  id: 123, date: '2026-12-02T08:00:00Z', ts: 1796198400, ts_event: 1796198400,
  tag: 'welcome', tags: ['course-123', 'welcome'], reason: 'synthetic', subject: 'synthetic', sending_ip: '192.0.2.1'}
const parse = value => parseBrevoEvents(Buffer.from(JSON.stringify(value)))
const request = body => new Request('http://localhost/api/webhooks/brevo/' + token, {method: 'POST', body})
const env = {BREVO_WEBHOOK_TOKEN: token}

test('config is disabled without at least 32 characters; token comparison is digest based and length safe', () => {
  for (const value of [undefined, '', 'short', 'x'.repeat(31)]) assert.equal(readBrevoWebhookConfig({BREVO_WEBHOOK_TOKEN: value}).enabled, false)
  for (const value of ['x'.repeat(32), token]) assert.equal(readBrevoWebhookConfig({BREVO_WEBHOOK_TOKEN: value}).enabled, true)
  assert.equal(matchesBrevoWebhookToken(token, token), true)
  assert.equal(matchesBrevoWebhookToken('', ''), false)
  assert.equal(matchesBrevoWebhookToken('short', 'short'), false)
  for (const value of ['y'.repeat(64), 'x', '', 'x'.repeat(1000)]) assert.equal(matchesBrevoWebhookToken(value, token), false)
  const source = readFileSync(new URL('../emails/brevo-webhook-config.ts', import.meta.url), 'utf8')
  assert.match(source, /timingSafeEqual\(digest\(candidate\), digest\(configured\)\)/)
  assert.match(source, /createHash\('sha256'\)/)
})

test('disabled and wrong-token handlers have identical responses without reading body or DB', async () => {
  let calls = 0
  const fail = async () => { calls++; throw new Error('must not run') }
  const bodies = []
  for (const settings of [{}, {BREVO_WEBHOOK_TOKEN: ''}, {BREVO_WEBHOOK_TOKEN: 'short'}, env]) {
    const response = await handleBrevoWebhook(request('not JSON'), 'wrong', {env: settings, getDb: fail, readBody: fail})
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    bodies.push(await response.text())
    assert.deepEqual(JSON.parse(bodies.at(-1)), {status: 'not_found'})
  }
  assert.equal(calls, 0)
  assert.equal(new Set(bodies).size, 1)
  const source = readFileSync(new URL('../emails/brevo-webhook.ts', import.meta.url), 'utf8')
  assert.match(source, /const tokenMatches = matchesBrevoWebhookToken\(token, config.enabled \? config.token : ''\)\s+if \(!config.enabled \|\| !tokenMatches\)/)
})

test('recorded synthetic events validate and map delivery events, while privacy events are ignored', () => {
  for (const status of Object.keys(deliveryRanks)) assert.equal(parse({...fixture, event: status})[0].status, status)
  for (const [input, expected] of [['hardBounce', 'hard_bounce'], ['softBounce', 'soft_bounce'], ['invalid', 'invalid_email'], ['invalidEmail', 'invalid_email'], ['DELIVERED', 'delivered']]) {
    assert.equal(deliveryStatus(input), expected)
  }
  for (const event of ['request', 'deferred', 'opened', 'unique_opened', 'click', 'proxy_open', 'error', 'unknown']) {
    assert.equal(parse({...fixture, event})[0].status, null)
  }
  assert.equal(parse([fixture, fixture]).length, 2)
  assert.equal(parse(Array(100).fill(fixture)).length, 100)
  assert.equal(parse(Array(101).fill(fixture)), null)
  for (const value of [[], null, true, 'string', {}, {event: null}, {event: []}, [fixture, null]]) assert.equal(parse(value), null)
  for (const key of ['email', 'id', 'date', 'ts', 'ts_event', 'ts_epoch', 'message-id', 'tag', 'tags', 'reason', 'subject', 'sending_ip']) {
    assert.equal(parse({...fixture, [key]: {bad: true}}), null)
  }
  for (const key of ['event', 'email', 'message-id', 'date', 'tag', 'reason', 'subject', 'sending_ip']) assert.equal(parse({...fixture, [key]: 'x'.repeat(2100)}), null)
  assert.equal(parse({...fixture, tags: [3]}), null)
  assert.equal(parse({...fixture, tags: Array(101).fill('tag')}), null)
  const parsed = parse(fixture)[0]
  for (const key of ['subject', 'reason', 'sending_ip', 'id']) assert.equal(Object.hasOwn(parsed, key), false)
})

test('timestamp provenance accepts bounded payload times and marks fallback times unsafe for suppression', () => {
  const now = new Date('2026-12-02T09:00:00Z')
  const epoch = Date.parse('2026-12-01T10:00:00Z')
  const parsed = fields => parseBrevoEvents(Buffer.from(JSON.stringify({event: 'delivered', ...fields})), now)[0]
  for (const [fields, expected] of [
    [{ts_event: 1700000000, ts_epoch: epoch}, 1700000000000],
    [{ts_event: '', ts_epoch: epoch}, epoch],
    [{date: '2026-12-01T00:00:00Z', ts: 1700000000}, Date.parse('2026-12-01T00:00:00Z')],
    [{date: '', ts: 1700000000}, 1700000000000],
    [{ts_event: Date.UTC(2020, 0, 1) / 1000}, Date.UTC(2020, 0, 1)],
    [{ts_epoch: now.getTime() + 86_400_000}, now.getTime() + 86_400_000],
  ]) {
    assert.equal(parsed(fields).at.getTime(), expected)
    assert.equal(parsed(fields).hasValidTimestamp, true)
  }
  for (const fields of [{}, {date: 'bad'}, {ts_event: 'bad', ts_epoch: ''},
    {ts_event: 'bad', ts_epoch: epoch}, {date: 'bad', ts: 1700000000},
    {ts_event: Date.UTC(2019, 11, 31) / 1000}, {ts_epoch: now.getTime() + 86_400_001}]) {
    assert.equal(parsed(fields).at.getTime(), now.getTime())
    assert.equal(parsed(fields).hasValidTimestamp, false)
  }
  const body = Buffer.from(JSON.stringify({event: 'spam', ts_event: epoch / 1000}))
  const replay = parseBrevoEvents(body, new Date(now.getTime() + 86_400_000))[0]
  assert.equal(replay.at.getTime(), epoch)
  assert.equal(replay.hasValidTimestamp, true)
})

test('timestamp priority never switches to a lower field across the future cutoff', () => {
  const selectedAt = Date.parse('2026-12-04T08:00:00Z')
  const lowerAt = Date.parse('2026-12-02T08:00:00Z')
  const body = Buffer.from(JSON.stringify({event: 'spam', ts_event: selectedAt / 1000,
    date: new Date(lowerAt).toISOString()}))
  // Initially and just before the cutoff, reject the selected field; never use date.
  for (const now of [new Date('2026-12-02T08:00:00Z'), new Date('2026-12-03T07:59:59Z')]) {
    const receipt = parseBrevoEvents(body, now)[0]
    assert.equal(receipt.hasValidTimestamp, false)
    assert.equal(receipt.at.getTime(), now.getTime())
  }
  // Once within bounds, every valid receipt uses the same ts_event, never date.
  for (const now of [new Date('2026-12-03T08:00:00Z'), new Date('2026-12-04T08:00:00Z')]) {
    const receipt = parseBrevoEvents(body, now)[0]
    assert.equal(receipt.hasValidTimestamp, true)
    assert.equal(receipt.at.getTime(), selectedAt)
    assert.notEqual(receipt.at.getTime(), lowerAt)
  }
})

test('rank table is idempotent and never downgrades; equal ranks use time', () => {
  const at = new Date('2026-12-02T08:00:00Z'), newer = new Date('2026-12-02T09:00:00Z')
  for (const [current, rank] of Object.entries(deliveryRanks)) {
    for (const [next, nextRank] of Object.entries(deliveryRanks)) {
      assert.equal(shouldApplyDelivery(current, at, next, at), nextRank > rank)
      assert.equal(shouldApplyDelivery(current, at, next, newer), nextRank >= rank)
      assert.equal(shouldApplyDelivery(current, newer, next, at), nextRank > rank)
      assert.equal(shouldApplyDelivery(current, at, next, null), nextRank > rank)
      assert.equal(shouldApplyDelivery(current, null, next, null), nextRank > rank)
    }
  }
  assert.equal(shouldApplyDelivery(null, null, 'delivered', at), true)
  assert.equal(shouldApplyDelivery(null, null, 'delivered', null), true)
  assert.equal(shouldApplyDelivery('delivered', null, 'delivered', at), true)
})

test('an untimed rank upgrade clears time provenance before a timed equal-rank event', () => {
  const deliveredAt = new Date('2026-12-02T12:00:00Z')
  const earlier = new Date('2026-12-02T11:00:00Z')
  const delivered = {status: 'delivered', at: deliveredAt}
  const untimed = {status: 'hard_bounce', at: null}
  const invalid = {status: 'invalid_email', at: earlier}
  const apply = events => events.reduce((current, next) =>
    shouldApplyDelivery(current.status, current.at, next.status, next.at) ? next : current,
  {status: null, at: null})
  // Untimed upgrades have unknown provenance; a timed rank-5 event fills it.
  assert.equal(shouldApplyDelivery('delivered', deliveredAt, 'hard_bounce', null), true)
  assert.equal(shouldApplyDelivery('hard_bounce', null, 'invalid_email', earlier), true)
  assert.deepEqual(apply([delivered, untimed, invalid]), invalid)
  // Reversing the valid events gives the same state: the rank-1 event cannot downgrade,
  // and an untimed rank-5 event cannot replace the already timed rank-5 event.
  assert.deepEqual(apply([invalid, untimed, delivered]), invalid)
})

test('handler rejects malformed/oversize input, ignores privacy events and retries DB errors without leaking data', async () => {
  const output = []
  const oldLog = console.log, oldError = console.error
  console.log = console.error = (...args) => output.push(args.join(' '))
  try {
    let dbCalls = 0
    const getDb = async () => { dbCalls++; throw new Error(JSON.stringify(fixture) + token) }
    for (const [body, code, status] of [
      ['{', 400, 'bad_request'], [JSON.stringify({event: 1}), 400, 'bad_request'],
      [JSON.stringify(Array(101).fill(fixture)), 400, 'bad_request'],
      ['x'.repeat(65537), 413, 'too_large'], [JSON.stringify({...fixture, event: 'opened'}), 200, 'ignored'],
      [JSON.stringify(fixture), 503, 'unavailable'],
    ]) {
      const response = await handleBrevoWebhook(request(body), token, {env, getDb})
      assert.equal(response.status, code)
      assert.deepEqual(await response.json(), {status})
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
    assert.equal(dbCalls, 1)
    const unmatched = await handleBrevoWebhook(request(JSON.stringify(fixture)), token, {env, getDb: async () => ({
      connect: async () => ({query: async () => ({rows: []}), release() {}}),
    })})
    assert.deepEqual(await unmatched.json(), {status: 'ignored'})
    await handleBrevoWebhook(request(''), 'wrong', {env, getDb})
  } finally { console.log = oldLog; console.error = oldError }
  for (const secret of [token, fixture.email, fixture['message-id'], 'fake-s5', fixture.subject]) assert.equal(output.join('\n').includes(secret), false)
  assert.ok(output.some(line => line.includes('brevo_webhook_unavailable')))
})

test('application uses primary matching, NULL-only fallback, address locks and rollback on failure', async () => {
  const makeDb = (matches, failSuppression = false) => {
    const calls = []
    let locked = false
    const db = {connect: async () => ({
      async query(sql, params) {
        calls.push({sql, params})
        if (sql.includes('pg_advisory_xact_lock')) locked = true
        const current = locked ? matches.afterLock ?? matches : matches
        if (sql.includes('SELECT s.id')) return {rows: sql.includes('course_emails t') ? current.fallback ?? [] : current.primary ?? []}
        if (failSuppression && sql.includes('INSERT INTO email_suppressions')) throw new Error('synthetic DB failure')
        return {rows: [], rowCount: 1}
      },
      release() { calls.push({sql: 'RELEASE'}) },
    })}
    return {db, calls}
  }
  const match = {id: 123, email: 's5-user@example.invalid'}
  const event = parse(fixture)[0]
  const {db, calls} = makeDb({primary: [match]})
  assert.equal(await applyBrevoEvent(db, event), 'applied')
  const matchingQueries = calls.filter(call => call.sql.includes('SELECT s.id'))
  assert.equal(matchingQueries.length, 2)
  assert.deepEqual(matchingQueries[1], matchingQueries[0])
  const update = calls.find(call => call.sql.startsWith('UPDATE email_sends'))
  assert.deepEqual(update.params, [123, 'hard_bounce', event.at, 5])
  assert.match(update.sql, /WHERE id=\$1::integer AND/)
  assert.match(update.sql, /delivery_event_at < \$3/)
  const lock = calls.findIndex(call => call.sql.includes('pg_advisory_xact_lock'))
  const insert = calls.findIndex(call => call.sql.includes('INSERT INTO email_suppressions'))
  const updateIndex = calls.indexOf(update)
  assert.ok(lock > 0 && lock < updateIndex && insert > updateIndex)
  assert.equal(calls.filter(call => call.sql.includes('pg_advisory_xact_lock')).length, 2)
  assert.deepEqual(calls[lock].params, [match.email])
  assert.match(calls[insert].sql, /cleared_at >= \$4::timestamptz/)
  assert.equal(calls.at(-2).sql, 'COMMIT')
  assert.equal(calls.at(-1).sql, 'RELEASE')

  const fallback = makeDb({fallback: [match]})
  assert.equal(await applyBrevoEvent(fallback.db, event), 'applied')
  assert.match(fallback.calls.find(call => call.sql.includes('course_emails t')).sql, /provider_message_id IS NULL/)
  const ambiguous = makeDb({fallback: [match, {...match, id: 124}]})
  assert.equal(await applyBrevoEvent(ambiguous.db, event), 'unmatched')
  assert.equal(ambiguous.calls.some(call => call.sql.startsWith('UPDATE')), false)
  for (const afterLock of [{}, {primary: [{...match, id: 124}]}, {primary: [match, {...match, id: 124}]}]) {
    const stale = makeDb({fallback: [match], afterLock})
    assert.equal(await applyBrevoEvent(stale.db, event), 'unmatched')
    assert.equal(stale.calls.some(call => call.sql.startsWith('UPDATE email_sends')), false)
    assert.equal(stale.calls.some(call => call.sql.includes('INSERT INTO email_suppressions')), false)
  }
  const mismatch = makeDb({primary: [match]})
  assert.equal(await applyBrevoEvent(mismatch.db, {...event, email: 'other@example.invalid'}), 'email_mismatch')
  assert.equal(mismatch.calls.some(call => call.sql.includes('email_suppressions')), false)
  for (const email of [null, '']) {
    const absent = makeDb({primary: [match]})
    assert.equal(await applyBrevoEvent(absent.db, {...event, email}), 'email_mismatch')
    assert.equal(absent.calls.some(call => call.sql.startsWith('UPDATE email_sends')), true)
    assert.equal(absent.calls.some(call => call.sql.includes('email_suppressions')), false)
  }
  for (const status of ['hard_bounce', 'invalid_email', 'spam']) {
    for (const fields of [{}, {ts_event: 'bad'}, {date: '2019-12-31T00:00:00Z'}, {ts_epoch: Date.now() + 172_800_000}]) {
      const receipt = parse({...fields, event: status, email: match.email, 'message-id': 'fake-s5'})[0]
      assert.equal(receipt.hasValidTimestamp, false)
      const ignored = makeDb({primary: [match]})
      assert.equal(await applyBrevoEvent(ignored.db, receipt), 'ignored')
      const invalidUpdate = ignored.calls.find(call => call.sql.startsWith('UPDATE email_sends'))
      assert.equal(invalidUpdate.params[2], null)
      assert.match(invalidUpdate.sql, /delivery_event_at=\$3::timestamptz,/)
      assert.match(invalidUpdate.sql, /OR \(\$3::timestamptz IS NOT NULL AND/)
      assert.equal(ignored.calls.some(call => call.sql.includes('email_suppressions')), false)
      const response = await handleBrevoWebhook(request(JSON.stringify({
        ...fields, event: status, email: match.email, 'message-id': 'fake-s5',
      })), token, {env, getDb: async () => ignored.db})
      assert.deepEqual(await response.json(), {status: 'ignored'})
    }
  }
  const delivered = makeDb({primary: [{...match, email: '  S5-USER@EXAMPLE.INVALID  '}]})
  await applyBrevoEvent(delivered.db, {...event, status: 'delivered', hasValidTimestamp: false})
  const deliveredLock = delivered.calls.findIndex(call => call.sql.includes('pg_advisory_xact_lock'))
  const deliveredUpdate = delivered.calls.findIndex(call => call.sql.startsWith('UPDATE email_sends'))
  assert.ok(deliveredLock > 0 && deliveredLock < deliveredUpdate)
  assert.deepEqual(delivered.calls[deliveredLock].params, [match.email])
  assert.equal(delivered.calls[deliveredUpdate].params[2], null)
  assert.match(delivered.calls[deliveredUpdate].sql, /COALESCE\(sent_at,\$3::timestamptz,now\(\)\)/)
  const failed = makeDb({primary: [match]}, true)
  await assert.rejects(applyBrevoEvent(failed.db, event), /synthetic DB failure/)
  assert.equal(failed.calls.at(-2).sql, 'ROLLBACK')
  assert.equal(failed.calls.at(-1).sql, 'RELEASE')
})
