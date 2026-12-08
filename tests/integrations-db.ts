import assert from 'node:assert/strict'
import { getPayload, type PayloadRequest } from 'payload'
import config from '../payload.config'
import { readIntegrations } from '../integrations/config'
import { integrationEndpoints } from '../integrations/endpoints'
import { intakeWebhook, processInbox } from '../integrations/intake'
import { retryOutbox, workOutbox } from '../integrations/worker'

const payload = await getPayload({config})
const db = payload.db.pool
try {
  // Other migrated proofs can enqueue unrelated rows in this disposable database.
  await db.query("UPDATE domain_events SET next_attempt_at=now()+interval '1 hour'")
  const course = await payload.create({collection:'courses', data:{
    title:'Integration proof', slug:'integration-proof', format:'video', state:'draft',
  }})
  const body = {provider:'payment', externalEventId:'payment:one', email:'intake@example.invalid', name:'Intake proof',
    courseSlug:course.slug, phone:'050-000 0000', marketingConsent:false, source:'payment_webhook'}
  const intake = (data: object) => intakeWebhook(db, Buffer.from(JSON.stringify(data)))
  const duplicates = await Promise.all(Array.from({length: 6}, () => intake(body)))
  assert.equal(duplicates.filter(status => status === 'processed').length, 1)
  assert.equal(duplicates.filter(status => status === 'duplicate').length, 5)
  assert.equal(await intake({...body, name:'Should not update'}), 'duplicate')
  const {rows: [learner]} = await db.query(`SELECT u.id,u.name,u.phone,count(e.id)::int AS enrollments
    FROM users u JOIN enrollments e ON e.user_id=u.id WHERE u.email=$1 AND e.course_id=$2 GROUP BY u.id`, [body.email, course.id])
  assert.deepEqual(learner, {id:learner.id, name:body.name, phone:'+972500000000', enrollments:1})
  assert.equal(await intake({...body, provider:'smoove'}), 'processed')
  const replayBody = {...body, externalEventId:'payment:transient', email:'replay@example.invalid'}
  // Simulate a DB failure between committing the inbox row and starting enrollment.
  const interruptedPool = {query:db.query.bind(db), connect:async () => { throw new Error('transient fixture') }}
  await assert.rejects(intakeWebhook(interruptedPool as unknown as typeof db, Buffer.from(JSON.stringify(replayBody))), /transient fixture/)
  assert.equal((await db.query("SELECT status FROM webhook_inbox WHERE external_event_id='payment:transient'")).rows[0].status, 'pending')
  const replayed = await Promise.all(Array.from({length:4}, () => intake(replayBody)))
  assert.deepEqual(replayed.sort(), ['duplicate','duplicate','duplicate','processed'])
  assert.equal((await db.query('SELECT count(*)::int AS count FROM enrollments e JOIN users u ON e.user_id=u.id WHERE u.email=$1', [replayBody.email])).rows[0].count, 1)
  const invalidReplay = {...body, externalEventId:'payment:transient-invalid', courseSlug:'unknown-replay-course'}
  await assert.rejects(intakeWebhook(interruptedPool as unknown as typeof db, Buffer.from(JSON.stringify(invalidReplay))), /transient fixture/)
  assert.equal(await intake(invalidReplay), 'failed')
  assert.equal(await intake(invalidReplay), 'duplicate')
  assert.equal(await intake({...body, externalEventId:'payment:invalid', email:null}), 'failed')
  assert.equal(await intake({...body, externalEventId:'payment:missing', courseSlug:'integration-not-ready'}), 'failed')
  assert.equal(await intake({...body, externalEventId:'payment:missing'}), 'duplicate')
  const {rows: [failed]} = await db.query("SELECT id,error,status FROM webhook_inbox WHERE external_event_id='payment:missing'")
  assert.deepEqual(failed, {id:failed.id, error:'unknown_course', status:'failed'})
  await payload.update({collection:'courses', id:course.id, data:{slug:'integration-not-ready'}})
  assert.equal(await processInbox(db, failed.id), 'processed')
  assert.equal(await processInbox(db, failed.id), 'unchanged')

  const retry = integrationEndpoints[0].handler
  const origin = payload.config.serverURL!
  const requestRetry = async (user: unknown, requestOrigin: string) => retry({payload, user,
    headers:new Headers({origin:requestOrigin}), url:origin + '/admin/api/integration-retry?kind=inbox&id=' + failed.id,
  } as PayloadRequest)
  await assert.rejects(requestRetry(null, origin), {status:403})
  await assert.rejects(requestRetry({role:'learner'}, origin), {status:403})
  await assert.rejects(requestRetry({role:'admin', disabled:true}, origin), {status:403})
  await assert.rejects(requestRetry({role:'admin'}, 'https://foreign.invalid'), {status:403})
  assert.equal((await requestRetry({role:'admin'}, origin)).status, 200)

  const enqueue = async (key: string, attempts = 0) => {
    const {rows: [row]} = await db.query(`INSERT INTO domain_events(type,user_id,course_id,payload,idempotency_key,attempts)
      VALUES('course_completed',$1,$2,'{}',$3,$4) RETURNING id`, [learner.id, course.id, key, attempts])
    return row.id
  }
  const read = async (id: number) => (await db.query(`SELECT status,attempts,last_error,processed_at,
    (next_attempt_at > now()) AS delayed FROM domain_events WHERE id=$1`, [id])).rows[0]
  const brevo = readIntegrations({BREVO_SYNC_ENABLED:'true', BREVO_API_KEY:'fixture',
    BREVO_EVENT_LISTS:'{"course_completed":{"operational":[10],"marketing":[20]}}'}).brevo
  const draftEvent = await enqueue('integration:draft')
  assert.equal(await workOutbox(db, brevo, async () => {assert.fail('Draft course must not trigger a delivery')}), 1)
  assert.equal((await read(draftEvent)).status, 'skipped_ineligible')
  // Delivery/backoff assertions below exercise a published course; draft events
  // are intentionally ineligible now that preview progress can exist.
  await payload.create({collection: 'lessons', data: {course: course.id, title: 'Integration published lesson', position: 10, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  const first = await enqueue('integration:one')
  let start!: () => void
  let release!: () => void
  const started = new Promise<void>(resolve => { start = resolve })
  const hold = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  const send: typeof fetch = async (_url, req) => {
    calls++
    start()
    await hold
    const contact = JSON.parse(String(req?.body))
    assert.equal(contact.email, body.email)
    assert.deepEqual(contact.listIds, [10])
    return new Response(null, {status:204})
  }
  const running = workOutbox(db, brevo, send)
  try {
    await Promise.race([started, running.then(() => assert.fail('Worker exited before its first delivery'))])
    assert.equal(await workOutbox(db, brevo, send), 0)
  } finally {
    release()
    await running
  }
  assert.equal(calls, 1)
  assert.equal((await read(first)).status, 'delivered')
  const retryable = await enqueue('integration:retry')
  const permanent = await enqueue('integration:dead', 7)
  const reject: typeof fetch = async () => new Response('PII is not logged', {status:429, headers:{'Retry-After':'600'}})
  assert.equal(await workOutbox(db, brevo, reject), 2)
  assert.deepEqual(await read(retryable), {status:'failed', attempts:1, last_error:'brevo_http_429', processed_at:null, delayed:true})
  assert.ok((await db.query(`SELECT next_attempt_at - updated_at >= interval '600 seconds' AS honored FROM domain_events WHERE id=$1`, [retryable])).rows[0].honored)
  const capped = await enqueue('integration:capped')
  assert.equal(await workOutbox(db, brevo, async () => new Response(null, {status:429, headers:{'Retry-After':'86400'}})), 1)
  const {rows: [delay]} = await db.query(`SELECT extract(epoch FROM next_attempt_at - updated_at)::float AS seconds
    FROM domain_events WHERE id=$1`, [capped])
  assert.ok(delay.seconds >= 3600 && delay.seconds < 3601)
  const dead = await read(permanent)
  assert.equal(dead.status, 'dead')
  assert.equal(dead.attempts, 8)
  assert.ok(dead.processed_at)
  assert.equal(await retryOutbox(db, permanent), true)
  assert.equal(await retryOutbox(db, first), false)
  assert.equal(await workOutbox(db, undefined, async () => { assert.fail('Unexpected external request') }), 1)
  assert.equal((await read(permanent)).status, 'skipped_not_configured')
  for (const status of [400, 401]) {
    const id = await enqueue('integration:permanent:' + status)
    assert.equal(await workOutbox(db, brevo, async () => new Response(null, {status})), 1)
    const event = await read(id)
    assert.equal(event.status, 'dead')
    assert.equal(event.attempts, 1)
    assert.equal(event.last_error, 'brevo_http_' + status)
    assert.ok(event.processed_at)
  }
  const bulk = async (user: unknown, requestOrigin: string) => retry({payload, user,
    headers:new Headers({origin:requestOrigin}), url:origin + '/admin/api/integration-retry?kind=skipped',
  } as PayloadRequest)
  await assert.rejects(bulk({role:'learner'}, origin), {status:403})
  await assert.rejects(bulk({role:'admin', disabled:true}, origin), {status:403})
  await assert.rejects(bulk({role:'admin'}, 'https://foreign.invalid'), {status:403})
  assert.deepEqual(await (await bulk({role:'admin'}, origin)).json(), {status:'queued', count:1})
  assert.equal((await read(permanent)).status, 'pending')
  assert.equal((await read(first)).status, 'delivered')
  console.log('PASS PostgreSQL enrollment idempotency, admin retry, concurrent outbox claims, and backoff/dead/skip transitions.')
} finally {
  await payload.destroy()
}
