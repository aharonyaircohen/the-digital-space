import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { applyBrevoEvent, handleBrevoWebhook } from '../emails/brevo-webhook'
import { parseBrevoEvents } from '../emails/brevo-events'
import { addSuppression, clearSuppression } from '../emails/suppression'
import { lockSuppressionAddressSql, normalizeEmailAddress } from '../emails/normalize-address'
import { enrollStudent } from '../students/postgres'

// Run only through the disposable local proof harness (same as email-suppression-db.ts).
const payload = await getPayload({config})
const db = payload.db.pool
const at = new Date('2026-12-02T08:00:00Z')
const later = new Date('2026-12-02T09:00:00Z')
let sequence = 0

try {
  const course = await payload.create({collection: 'courses', data: {title: 'S5 synthetic proof', format: 'video', state: 'draft'}})
  const template = await payload.create({collection: 'course-emails', data: {
    course: course.id, key: 's5-welcome', title: 'S5 synthetic template', status: 'draft', trigger: 'enrollment', subject: 'Synthetic', body: 'Synthetic',
  }})
  async function make(status = 'sent', uncertain = false, providerNull = false) {
    const n = ++sequence
    const email = `s5-proof-${n}@example.invalid`
    const user = (await enrollStudent(db, {email, name: 'Synthetic', source: 'manual', courseIds: [course.id]})).studentId!
    const message = `s5-fake-${n}@example.invalid`
    const {rows: [row]} = await db.query<{id: number}>(
      `INSERT INTO email_sends (course_email_id, user_id, course_id, status, attempts, provider_message_id, delivery_uncertain)
       VALUES ($1::integer,$2::integer,$3::integer,$4::enum_email_sends_status,1,$5::text,$6::boolean) RETURNING id`,
      [template.id, user, course.id, status, providerNull ? null : message, uncertain],
    )
    return {id: row.id, email, user, message}
  }
  type Fixture = Awaited<ReturnType<typeof make>>
  function event(row: Fixture, status: string, time = at, fields = {}, receivedAt = later) {
    return parseBrevoEvents(Buffer.from(JSON.stringify({event: status, email: row.email, 'message-id': row.message,
      date: time.toISOString(), ...fields})), receivedAt)![0]
  }
  async function stored(row: Fixture) {
    return (await db.query('SELECT * FROM email_sends WHERE id=$1::integer', [row.id])).rows[0]
  }
  async function suppressions(row: Fixture) {
    return (await db.query('SELECT * FROM email_suppressions WHERE email=normalize_email_address($1::text) ORDER BY id', [row.email])).rows
  }

  // Both bracket directions and surrounding whitespace match the primary provider id.
  for (const brackets of [false, true]) {
    const row = await make()
    if (brackets) await db.query('UPDATE email_sends SET provider_message_id=$2::text WHERE id=$1::integer', [row.id, ` <${row.message}> `])
    assert.equal(await applyBrevoEvent(db, event(row, 'delivered', at, {'message-id': brackets ? row.message : ` <${row.message}> `})), 'applied')
    assert.equal((await stored(row)).delivery_status, 'delivered')
  }

  const fallback = await make('unknown', true, true)
  assert.equal(await applyBrevoEvent(db, event(fallback, 'delivered', at, {
    tags: [`course-${course.id}`, template.key], email: `  ${fallback.email.toUpperCase()}  `,
  })), 'applied')
  assert.equal((await stored(fallback)).status, 'sent')
  // Missing tags, mismatching email, non-NULL provider id and ambiguous candidates cannot fall back.
  for (const fields of [{tags: [template.key]}, {tags: [`course-${course.id}`, template.key], email: 'other@example.invalid'}]) {
    const row = await make('unknown', true, true)
    assert.equal(await applyBrevoEvent(db, event(row, 'delivered', at, fields)), 'unmatched')
    assert.equal((await stored(row)).delivery_status, null)
  }
  const noFallback = await make('unknown')
  assert.equal(await applyBrevoEvent(db, event(noFallback, 'delivered', at, {'message-id': 'missing', tags: [`course-${course.id}`, template.key]})), 'unmatched')
  const ambiguous = await make('unknown', true, true)
  const secondTemplate = await payload.create({collection: 'course-emails', data: {
    course: course.id, key: 's5-second', title: 'Synthetic', status: 'draft', trigger: 'enrollment', subject: 'Synthetic', body: 'Synthetic',
  }})
  await db.query(`INSERT INTO email_sends (course_email_id,user_id,course_id,status,attempts) VALUES ($1::integer,$2::integer,$3::integer,'unknown',1)`, [secondTemplate.id, ambiguous.user, course.id])
  assert.equal(await applyBrevoEvent(db, event(ambiguous, 'delivered', at, {tags: [`course-${course.id}`, template.key, secondTemplate.key]})), 'unmatched')

  for (const [status, reason] of [['hard_bounce', 'hard_bounce'], ['invalid_email', 'invalid'], ['spam', 'complaint']]) {
    const row = await make()
    // Stored address is canonicalized; provider's spelling is never used for insertion.
    await db.query('UPDATE users SET email=$2::text WHERE id=$1::integer', [row.user, row.email.toUpperCase()])
    await applyBrevoEvent(db, event(row, status))
    const before = await stored(row)
    await applyBrevoEvent(db, event(row, status))
    assert.deepEqual(await stored(row), before)
    const saved = await suppressions(row)
    assert.equal(saved.length, 1)
    assert.equal(saved[0].reason, reason)
    assert.equal(saved[0].email, row.email)
    assert.equal(saved[0].created_by_id, null)
    assert.equal(saved[0].note, 'brevo:' + status)
  }
  for (const status of ['soft_bounce', 'blocked', 'delivered', 'unsubscribed']) {
    const row = await make()
    await applyBrevoEvent(db, event(row, status))
    assert.equal((await stored(row)).delivery_status, status)
    assert.equal((await suppressions(row)).length, 0)
  }

  const ranked = await make()
  await applyBrevoEvent(db, event(ranked, 'delivered'))
  await applyBrevoEvent(db, event(ranked, 'hard_bounce'))
  const strongest = await stored(ranked)
  await applyBrevoEvent(db, event(ranked, 'delivered', later))
  assert.deepEqual(await stored(ranked), strongest)
  await applyBrevoEvent(db, event(ranked, 'invalid_email', later))
  assert.equal((await stored(ranked)).delivery_status, 'invalid_email')
  await applyBrevoEvent(db, event(ranked, 'hard_bounce'))
  assert.equal((await stored(ranked)).delivery_status, 'invalid_email')
  // Concurrent receipts obey the same ranking rule.
  const concurrent = await make()
  await Promise.all(['delivered', 'spam', 'hard_bounce'].map(status => applyBrevoEvent(db, event(concurrent, status))))
  assert.equal((await stored(concurrent)).delivery_status, 'spam')
  assert.equal((await suppressions(concurrent)).length, 1)

  for (const [status, uncertain, resolves] of [
    ['unknown', false, true], ['unknown', true, true], ['dead', true, true], ['dead', false, false],
    ['failed', true, false], ['expired', true, false], ['skipped', true, false], ['sending', true, false], ['sent', true, false],
  ] as const) {
    const row = await make(status, uncertain)
    await applyBrevoEvent(db, event(row, 'delivered'))
    const saved = await stored(row)
    assert.equal(saved.status, resolves ? 'sent' : status)
    assert.equal(saved.delivery_uncertain, resolves ? false : uncertain)
    assert.equal(saved.sent_at?.getTime() ?? null, resolves ? at.getTime() : null)
    assert.equal(saved.last_error, resolves ? 'confirmed_by_delivery_event' : null)
    assert.equal(saved.resolved_by_id, null)
    assert.equal(saved.resolved_at !== null, resolves)
  }

  // Receipt-time fallbacks do not order events or write on an equal-rank replay.
  for (const status of ['delivered', 'unsubscribed', 'soft_bounce', 'blocked', 'hard_bounce', 'invalid_email', 'spam']) {
    const row = await make()
    await applyBrevoEvent(db, event(row, status, at, {date: undefined}))
    const first = await stored(row)
    assert.equal(first.delivery_status, status)
    assert.equal(first.delivery_event_at, null)
    // Distinct transaction times ensure an accidental replay write is observable.
    await db.query('SELECT pg_sleep(0.01)')
    await applyBrevoEvent(db, event(row, status, at, {date: undefined}, new Date(later.getTime() + 86_400_000)))
    const replayed = await stored(row)
    assert.equal(replayed.updated_at.getTime(), first.updated_at.getTime())
    assert.deepEqual(replayed, first)
    // A provider time earlier than either receipt still fills the unset event time.
    await applyBrevoEvent(db, event(row, status, at))
    assert.equal((await stored(row)).delivery_event_at.getTime(), at.getTime())
  }
  const provenance = await make()
  const deliveredAt = new Date('2026-12-02T12:00:00Z')
  const invalidAt = new Date('2026-12-02T11:00:00Z')
  await applyBrevoEvent(db, event(provenance, 'delivered', deliveredAt))
  await applyBrevoEvent(db, event(provenance, 'hard_bounce', later, {date: undefined}))
  assert.equal((await stored(provenance)).delivery_status, 'hard_bounce')
  assert.equal((await stored(provenance)).delivery_event_at, null)
  await applyBrevoEvent(db, event(provenance, 'invalid_email', invalidAt))
  const finalProvenance = await stored(provenance)
  assert.equal(finalProvenance.delivery_status, 'invalid_email')
  assert.equal(finalProvenance.delivery_event_at.getTime(), invalidAt.getTime())
  // Reversing the valid events gives the same delivery state. An untimed upgrade
  // clears provenance; a timed equal-rank event fills it. Untimed equal-rank events
  // cannot replace a timed rank-5 event, and delivered (rank 1) cannot downgrade it.
  const reversed = await make()
  await applyBrevoEvent(db, event(reversed, 'invalid_email', invalidAt))
  const beforeUntimed = await stored(reversed)
  await applyBrevoEvent(db, event(reversed, 'hard_bounce', later, {date: undefined}))
  assert.deepEqual(await stored(reversed), beforeUntimed)
  await applyBrevoEvent(db, event(reversed, 'delivered', deliveredAt))
  const finalReversed = await stored(reversed)
  assert.equal(finalReversed.delivery_status, finalProvenance.delivery_status)
  assert.equal(finalReversed.delivery_event_at.getTime(), finalProvenance.delivery_event_at.getTime())

  const noTimeResolution = await make('unknown', true)
  await applyBrevoEvent(db, event(noTimeResolution, 'delivered', at, {date: undefined}))
  const resolvedWithoutTime = await stored(noTimeResolution)
  assert.equal(resolvedWithoutTime.status, 'sent')
  assert.equal(resolvedWithoutTime.delivery_uncertain, false)
  assert.equal(resolvedWithoutTime.delivery_event_at, null)
  assert.ok(resolvedWithoutTime.sent_at)
  assert.equal(resolvedWithoutTime.sent_at.getTime(), resolvedWithoutTime.resolved_at.getTime())
  assert.equal(resolvedWithoutTime.last_error, 'confirmed_by_delivery_event')
  await db.query('SELECT pg_sleep(0.01)')
  await applyBrevoEvent(db, event(noTimeResolution, 'delivered', at, {date: undefined}, new Date(later.getTime() + 86_400_000)))
  assert.deepEqual(await stored(noTimeResolution), resolvedWithoutTime)

  // A resend-style holder takes address then row. While it holds the address,
  // the webhook must wait without owning the row (FOR UPDATE NOWAIT proves this).
  for (const scenario of ['delivered', 'hard_bounce', 'stale_fallback']) {
    const staleFallback = scenario === 'stale_fallback'
    const status = staleFallback ? 'hard_bounce' : scenario
    const row = await make('sent', false, staleFallback)
    const beforeWorker = await stored(row)
    const workerMessage = 's5-different-provider-id@example.invalid'
    const holder = await db.connect()
    const order: string[] = []
    let signalLockAttempt!: () => void
    const lockAttempt = new Promise<void>(resolve => { signalLockAttempt = resolve })
    const observedDb = new Proxy(db, {get(target, property, receiver) {
      if (property !== 'connect') return Reflect.get(target, property, receiver)
      return async () => {
        const client = await target.connect()
        return new Proxy(client, {get(connection, key) {
          if (key === 'query') return (sql: string, values?: unknown[]) => {
            if (sql === lockSuppressionAddressSql) {
              order.push('address')
              signalLockAttempt()
            }
            if (sql.startsWith('UPDATE email_sends')) order.push('row')
            return connection.query(sql, values)
          }
          const value = Reflect.get(connection, key)
          return typeof value === 'function' ? value.bind(connection) : value
        }})
      }
    }})
    let holding = false
    let pending: Promise<string> | undefined
    let completed = false
    try {
      await holder.query('BEGIN')
      holding = true
      await holder.query(lockSuppressionAddressSql, [normalizeEmailAddress(row.email)])
      pending = applyBrevoEvent(observedDb, event(row, status, at,
        staleFallback ? {tags: [`course-${course.id}`, template.key]} : {})).then(result => { completed = true; return result })
      await Promise.race([lockAttempt, pending.then(() => { throw new Error('Expected webhook address-lock wait') })])
      assert.equal(completed, false)
      await holder.query('SELECT id FROM email_sends WHERE id=$1::integer FOR UPDATE NOWAIT', [row.id])
      if (staleFallback) {
        // The worker finishes while the fallback receipt waits on its address lock.
        await holder.query('UPDATE email_sends SET provider_message_id=$2::text WHERE id=$1::integer', [row.id, workerMessage])
      }
      await holder.query('COMMIT')
      holding = false
      assert.equal(await pending, staleFallback ? 'unmatched' : 'applied')
      if (staleFallback) {
        assert.deepEqual(order, ['address'])
        assert.deepEqual(await stored(row), {...beforeWorker, provider_message_id: workerMessage})
        assert.equal((await suppressions(row)).length, 0)
        continue
      }
      assert.equal(order[0], 'address')
      assert.equal(order[1], 'row')
      // System suppression re-acquires the same advisory lock in this transaction.
      assert.deepEqual(order, status === 'hard_bounce' ? ['address', 'row', 'address'] : ['address', 'row'])
      assert.equal((await stored(row)).delivery_status, status)
      assert.equal((await suppressions(row)).length, status === 'hard_bounce' ? 1 : 0)
    } finally {
      if (holding) await holder.query('ROLLBACK')
      holder.release()
      await pending?.catch(() => {})
    }
  }

  const active = await make()
  await addSuppression(db, {email: active.email, reason: 'manual', note: 'synthetic'})
  const original = await suppressions(active)
  await applyBrevoEvent(db, event(active, 'spam'))
  assert.deepEqual(await suppressions(active), original)

  const mismatch = await make()
  assert.equal(await applyBrevoEvent(db, event(mismatch, 'spam', at, {email: 'other@example.invalid'})), 'email_mismatch')
  assert.equal((await stored(mismatch)).delivery_status, 'spam')
  assert.equal((await suppressions(mismatch)).length, 0)
  const absentEmail = await make()
  assert.equal(await applyBrevoEvent(db, event(absentEmail, 'hard_bounce', at, {email: undefined})), 'email_mismatch')
  assert.equal((await stored(absentEmail)).delivery_status, 'hard_bounce')
  assert.equal((await suppressions(absentEmail)).length, 0)

  for (const clearedAt of [at, later]) {
    const cleared = await make()
    await applyBrevoEvent(db, event(cleared, 'spam'))
    await clearSuppression(db, {email: cleared.email, confirm: true})
    await db.query('UPDATE email_suppressions SET cleared_at=$2::timestamptz WHERE email=$1::text', [cleared.email, clearedAt])
    const replay = event(cleared, 'spam', at, {}, new Date(later.getTime() + 86_400_000))
    assert.equal(replay.hasValidTimestamp, true)
    assert.equal(replay.at.getTime(), at.getTime())
    const beforeReplay = await stored(cleared)
    await applyBrevoEvent(db, replay)
    assert.deepEqual(await stored(cleared), beforeReplay)
    assert.equal((await suppressions(cleared)).length, 1)
    assert.ok((await suppressions(cleared))[0].cleared_at)
  }
  // Fallback receipt times may record delivery but must never authorize suppression.
  for (const status of ['hard_bounce', 'invalid_email', 'spam']) {
    const noTimestamp = await make()
    const receipt = event(noTimestamp, status, at, {date: undefined})
    assert.equal(receipt.hasValidTimestamp, false)
    assert.equal(await applyBrevoEvent(db, receipt), 'ignored')
    assert.equal((await stored(noTimestamp)).delivery_status, status)
    assert.equal((await suppressions(noTimestamp)).length, 0)
  }
  for (const fields of [{date: 'bad'}, {date: '2019-12-31T00:00:00Z'},
    {date: undefined, ts_epoch: later.getTime() + 172_800_000}]) {
    const invalidTimestamp = await make()
    const receipt = event(invalidTimestamp, 'spam', at, fields)
    assert.equal(receipt.hasValidTimestamp, false)
    assert.equal(await applyBrevoEvent(db, receipt), 'ignored')
    assert.equal((await stored(invalidTimestamp)).delivery_status, 'spam')
    assert.equal((await suppressions(invalidTimestamp)).length, 0)
  }
  const clearedWithoutTimestamp = await make()
  await addSuppression(db, {email: clearedWithoutTimestamp.email, reason: 'manual'})
  await clearSuppression(db, {email: clearedWithoutTimestamp.email})
  await db.query('UPDATE email_suppressions SET cleared_at=$2::timestamptz WHERE email=$1::text',
    [clearedWithoutTimestamp.email, at])
  // Parse the same timestamp-less body at two later receipt times, including after clearance.
  for (const receivedAt of [later, new Date(later.getTime() + 86_400_000)]) {
    const replay = event(clearedWithoutTimestamp, 'spam', at, {date: undefined}, receivedAt)
    assert.equal(await applyBrevoEvent(db, replay), 'ignored')
    assert.equal((await stored(clearedWithoutTimestamp)).delivery_status, 'spam')
    const saved = await suppressions(clearedWithoutTimestamp)
    assert.equal(saved.length, 1)
    assert.ok(saved[0].cleared_at)
  }
  const clearedBefore = await make()
  await addSuppression(db, {email: clearedBefore.email, reason: 'manual'})
  await clearSuppression(db, {email: clearedBefore.email})
  await db.query("UPDATE email_suppressions SET cleared_at=$2::timestamptz WHERE email=$1::text", [clearedBefore.email, new Date(at.getTime() - 1000)])
  await applyBrevoEvent(db, event(clearedBefore, 'hard_bounce'))
  assert.equal((await suppressions(clearedBefore)).length, 2)

  const missing = await make()
  const before = await stored(missing)
  assert.equal(await applyBrevoEvent(db, event(missing, 'spam', at, {'message-id': 'fake-unmatched'})), 'unmatched')
  assert.deepEqual(await stored(missing), before)
  assert.equal((await suppressions(missing)).length, 0)

  // Full enabled handler uses the real DB and bounded body reader.
  const token = 's5-synthetic-token-'.padEnd(64, 'x')
  const handled = await make('unknown')
  const response = await handleBrevoWebhook(new Request('http://localhost/', {method: 'POST', body: JSON.stringify({
    event: 'delivered', 'message-id': handled.message, email: handled.email, date: at.toISOString(),
  })}), token, {env: {BREVO_WEBHOOK_TOKEN: token}, getDb: async () => db})
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {status: 'ok'})
  assert.equal((await stored(handled)).status, 'sent')
  console.log('brevo_webhook_db_proof_passed')
} finally {
  await payload.destroy()
}
