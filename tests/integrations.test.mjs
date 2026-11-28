import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {readAppConfig} from '../staging/environment.ts'
import {createHmac} from 'node:crypto'
import {readIntegrations} from '../integrations/config.ts'
import {validWebhookSignature} from '../integrations/signature.ts'
import {contactLists, deliverBrevo, retryAfterSeconds} from '../integrations/brevo.ts'
import {backoffSeconds, workOutbox} from '../integrations/worker.ts'

const secret = 's'.repeat(32)
const now = 1_790_000_000
const body = Buffer.from('{"name":"נועה"}')
const sign = (timestamp, data = body) => 'sha256=' + createHmac('sha256', secret).update(timestamp + '.').update(data).digest('hex')

test('HMAC binds timestamp and exact bytes and rejects malformed signatures and replay', () => {
  assert.ok(validWebhookSignature(secret, String(now), sign(now), body, now))
  assert.ok(validWebhookSignature(secret, String(now - 300), sign(now - 300), body, now))
  assert.equal(validWebhookSignature(secret, String(now - 301), sign(now - 301), body, now), false)
  assert.equal(validWebhookSignature(secret, String(now + 301), sign(now + 301), body, now), false)
  assert.equal(validWebhookSignature(secret, String(now + 1), sign(now), body, now), false)
  assert.equal(validWebhookSignature(secret, String(now), sign(now), Buffer.concat([body, Buffer.from(' ')]), now), false)
  assert.equal(validWebhookSignature(secret, String(now), 'sha256=abc', body, now), false)
})

test('integrations are opt-in and reject ambiguous marketing list classification', () => {
  assert.deepEqual(readIntegrations({}), {webhookSecret: undefined, brevo: undefined})
  assert.throws(() => readIntegrations({BREVO_SYNC_ENABLED:'true'}), /BREVO_API_KEY/)
  assert.equal(readIntegrations({BREVO_API_KEY:'fixture'}).brevo, undefined)
  assert.throws(() => readIntegrations({WEBHOOK_SECRET:'short'}), /WEBHOOK_SECRET/)
  assert.throws(() => readIntegrations({BREVO_SYNC_ENABLED:'1'}), /BREVO_SYNC_ENABLED/)
  assert.throws(() => readIntegrations({BREVO_EVENT_LISTS:'{"course_completed":{"marketing":[20]},"lesson_completed":{"operational":[20]}}'}), /BREVO_EVENT_LISTS/)
})

test('retry backoff doubles and caps at one hour', () => {
  assert.deepEqual([1, 2, 3, 7, 8].map(backoffSeconds), [60, 120, 240, 3600, 3600])
})

const config = readIntegrations({BREVO_SYNC_ENABLED:'true', BREVO_API_KEY:'fixture',
  BREVO_EVENT_LISTS:'{"course_completed":{"marketing":[20],"operational":[10]}}'}).brevo
test('Brevo upserts with distinct milestone, operational lists, and consent filtering', async () => {
  const contact = {email:'learner@example.invalid', name:'נועה', phone:null, courses:'קורס', progress:75, consent:false}
  assert.deepEqual(contactLists(config, 'course_completed', false), [10])
  assert.deepEqual(contactLists(config, 'course_completed', true), [10, 20])
  assert.deepEqual(contactLists(config, 'lesson_completed', true), [])
  let calls = 0
  assert.equal(await deliverBrevo(config, 'course_completed', contact, async (url, request) => {
    calls++
    assert.equal(url, 'https://api.brevo.com/v3/contacts')
    assert.deepEqual(JSON.parse(request.body), {email:contact.email, updateEnabled:true, listIds:[10],
      attributes:{FIRSTNAME:contact.name, COURSES:contact.courses, COURSE_PROGRESS:75, COURSE_COMPLETED:true}})
    return new Response(null, {status:204})
  }), null)
  assert.equal(calls, 1)
  assert.deepEqual(await deliverBrevo(config, 'course_completed', contact, async () =>
    new Response('private response', {status:429})), {code:'brevo_http_429', permanent:false, retryAfter:undefined})
})

test('unconfigured worker marks rows skipped without touching contacts or making requests', async () => {
  let claims = 0
  const finished = []
  const connection = {release() {}, async query(sql, params) {
    if (['BEGIN', 'COMMIT'].includes(sql)) return
    if (sql.includes('SKIP LOCKED')) return {rows: claims++ ? [] : [{id:1, type:'course_completed', attempts:0}]}
    if (sql.includes('UPDATE domain_events')) { finished.push(params); return }
    assert.fail('Unexpected query for unconfigured worker')
  }}
  let calls = 0
  assert.equal(await workOutbox({connect:async () => connection}, undefined, async () => { calls++ }), 1)
  assert.deepEqual(finished, [[1, 'skipped_not_configured', 0]])
  assert.equal(calls, 0)
})

test('inbox conflict acknowledges duplicates without opening an enrollment transaction', async () => {
  const {intakeWebhook} = await import('../integrations/intake.ts')
  const duplicate = Buffer.from(JSON.stringify({provider:'payment', externalEventId:'payment:123'}))
  const pool = {
    async query(sql, parameters) {
      if (sql.startsWith('SELECT id,status')) {
        assert.deepEqual(parameters, ['payment', 'payment:123'])
        return {rows:[{id:7,status:'processed'}]}
      }
      assert.match(sql, /ON CONFLICT \(provider,external_event_id\) DO NOTHING/)
      assert.deepEqual(parameters, ['payment', 'payment:123', duplicate.toString()])
      return {rows: []}
    },
    async connect() { assert.fail('Duplicate must not open an enrollment transaction') },
  }
  assert.equal(await intakeWebhook(pool, duplicate), 'duplicate')
})

test('Brevo sends only E.164 phone numbers and omits empty list IDs', async () => {
  for (const phone of ['+972500000000', '050 000 0000', '+012345', null]) {
    let sent
    const result = await deliverBrevo(config, 'lesson_completed',
      {email:'learner@example.invalid', name:'Learner', courses:'', progress:0, consent:false, phone},
      async (_url, init) => {
        sent = JSON.parse(init.body)
        return new Response(null, {status:204})
      })
    assert.equal(result, null)
    assert.ok(!('listIds' in sent))
    assert.equal(sent.attributes.PHONE, phone === '+972500000000' || phone === '050 000 0000' ? '+972500000000' : undefined)
  }
})
test('Retry-After accepts delay seconds and HTTP dates', () => {
  const now = Date.parse('Sat, 28 Nov 2026 12:00:00 GMT')
  assert.equal(retryAfterSeconds('120', now), 120)
  assert.equal(retryAfterSeconds('Sat, 28 Nov 2026 12:05:00 GMT', now), 300)
  assert.equal(retryAfterSeconds('Sat, 28 Nov 2026 11:55:00 GMT', now), 0)
  assert.equal(retryAfterSeconds('invalid', now), undefined)
})

test('enabled sync without credentials stops app config and worker startup', () => {
  const settings = {APP_ENV:'local', DATABASE_URL:'postgres://127.0.0.1/test',
    PAYLOAD_SECRET:secret, BREVO_SYNC_ENABLED:'true'}
  assert.throws(() => readAppConfig(settings), /BREVO_API_KEY/)
  const result = spawnSync(process.execPath, ['integrations/run-worker.ts'], {
    env:{...settings, DATABASE_URL:''}, encoding:'utf8',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /outbox_failed/)
  assert.doesNotMatch(result.stdout, /Outbox rows handled/)
})
