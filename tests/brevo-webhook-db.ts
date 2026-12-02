import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { applyBrevoEvent, handleBrevoWebhook } from '../emails/brevo-webhook'
import { parseBrevoEvents } from '../emails/brevo-events'
import { addSuppression, clearSuppression } from '../emails/suppression'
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
       VALUES ($1,$2,$3,$4,1,$5,$6) RETURNING id`,
      [template.id, user, course.id, status, providerNull ? null : message, uncertain],
    )
    return {id: row.id, email, user, message}
  }
  type Fixture = Awaited<ReturnType<typeof make>>
  function event(row: Fixture, status: string, time = at, fields = {}) {
    return parseBrevoEvents(Buffer.from(JSON.stringify({event: status, email: row.email, 'message-id': row.message,
      date: time.toISOString(), ...fields})))![0]
  }
  async function stored(row: Fixture) {
    return (await db.query('SELECT * FROM email_sends WHERE id=$1', [row.id])).rows[0]
  }
  async function suppressions(row: Fixture) {
    return (await db.query('SELECT * FROM email_suppressions WHERE email=normalize_email_address($1) ORDER BY id', [row.email])).rows
  }

  // Both bracket directions and surrounding whitespace match the primary provider id.
  for (const brackets of [false, true]) {
    const row = await make()
    if (brackets) await db.query('UPDATE email_sends SET provider_message_id=$2 WHERE id=$1', [row.id, ` <${row.message}> `])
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
  await db.query(`INSERT INTO email_sends (course_email_id,user_id,course_id,status,attempts) VALUES ($1,$2,$3,'unknown',1)`, [secondTemplate.id, ambiguous.user, course.id])
  assert.equal(await applyBrevoEvent(db, event(ambiguous, 'delivered', at, {tags: [`course-${course.id}`, template.key, secondTemplate.key]})), 'unmatched')

  for (const [status, reason] of [['hard_bounce', 'hard_bounce'], ['invalid_email', 'invalid'], ['spam', 'complaint']]) {
    const row = await make()
    // Stored address is canonicalized; provider's spelling is never used for insertion.
    await db.query('UPDATE users SET email=$2 WHERE id=$1', [row.user, row.email.toUpperCase()])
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
  await applyBrevoEvent(db, event(absentEmail, 'hard_bounce', at, {email: undefined}))
  assert.equal((await suppressions(absentEmail)).length, 1)

  for (const clearedAt of [at, later]) {
    const cleared = await make()
    await applyBrevoEvent(db, event(cleared, 'spam'))
    await clearSuppression(db, {email: cleared.email, confirm: true})
    await db.query('UPDATE email_suppressions SET cleared_at=$2 WHERE email=$1', [cleared.email, clearedAt])
    await applyBrevoEvent(db, event(cleared, 'spam'))
    assert.equal((await suppressions(cleared)).length, 1)
    assert.ok((await suppressions(cleared))[0].cleared_at)
  }
  const clearedBefore = await make()
  await addSuppression(db, {email: clearedBefore.email, reason: 'manual'})
  await clearSuppression(db, {email: clearedBefore.email})
  await db.query("UPDATE email_suppressions SET cleared_at=$2 WHERE email=$1", [clearedBefore.email, new Date(at.getTime() - 1000)])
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
