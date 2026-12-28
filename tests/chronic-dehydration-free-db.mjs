import assert from 'node:assert/strict'
import pg from 'pg'
import {store} from '../auth/google-store.ts'
import {buildGoogleHandlers} from '../auth/google-handlers.ts'
import {googleSessionCookie} from '../auth/google-tokens.ts'
import {chronicDehydrationEntry as entry} from '../courses/chronic-dehydration-policy.ts'
import {enrollFreeCourse} from '../courses/free-enrollment-postgres.ts'
import {submitFreeEnrollment} from '../courses/free-enrollment.ts'

// Only a dedicated, migrated, run-owned loopback PostgreSQL 16 database.
const url = new URL(process.env.DATABASE_URL)
assert.equal(url.hostname, '127.0.0.1')
assert.equal(url.pathname, '/t76_free')
const pool = new pg.Pool({connectionString: url.href})
const payload = {db: {pool}}
const sessions = store(payload)
const origin = 'https://staging.example.invalid'
Object.assign(process.env, {APP_ENV: 'staging', SERVER_URL: origin, GOOGLE_CLIENT_ID: 'fixture-client', GOOGLE_CLIENT_SECRET: 'fixture-secret', REGISTRATION_OPEN: 'false'})
delete process.env.NEXT_PUBLIC_SERVER_URL
const stamp = Date.now().toString(36)
const identity = label => ({sub: 't76-' + label + '-' + stamp, email: `t76-${label}-${stamp}@example.invalid`, email_verified: true})
const counts = async () => (await pool.query(`SELECT
  (SELECT count(*)::int FROM email_sends) AS email_sends,
  (SELECT count(*)::int FROM webhook_inbox) AS inbox,
  (SELECT count(*)::int FROM domain_events) AS domain_events,
  (SELECT count(*)::int FROM course_consents) AS consents`)).rows[0]
const grant = async id => {
  const db = await pool.connect()
  try {await db.query('BEGIN'); const result = await enrollFreeCourse(db, id); await db.query('COMMIT'); return result}
  catch (error) {await db.query('ROLLBACK'); throw error} finally {db.release()}
}
try {
  assert.match((await pool.query('SHOW server_version')).rows[0].server_version, /^16\./)
  async function ownedCourse(title, slug, state) {
    const existing = (await pool.query('SELECT id,title FROM courses WHERE slug=$1', [slug])).rows[0]
    if (existing) {assert.equal(existing.title, title); return existing.id}
    return (await pool.query('INSERT INTO courses(title,slug,state) VALUES($1,$2,$3) RETURNING id', [title, slug, state])).rows[0].id
  }
  const target = await ownedCourse('Synthetic free course', 'chronic-dehydration-1', 'published')
  const card = await ownedCourse('Synthetic metadata', 'site-catalog-water', 'draft')
  const before = await counts()
  let nonce
  const claims = identity('callback')
  const handlers = buildGoogleHandlers({config: () => ({origin, clientID: 'fixture-client', clientSecret: 'fixture-secret'}), store: async () => sessions,
    audit() {}, exchange: async () => 'verified-token', verify: async () => ({...claims, aud: 'fixture-client', nonce})})
  const callback = async () => {
    const start = await handlers.attempt(new Request(origin + '/auth/google/attempt?next=' + encodeURIComponent(entry), {method: 'POST', headers: {origin}}))
    const oauth = new URL(start.headers.get('location')); nonce = oauth.searchParams.get('nonce')
    return handlers.callback(new Request(origin + '/auth/google/callback?' + new URLSearchParams({state: oauth.searchParams.get('state'), code: 'fixture-code', course: String(card), next: '/courses/masa-banishima/consent'}), {headers: {cookie: start.headers.getSetCookie()[0].split(';')[0]}}))
  }
  const response = await callback()
  assert.equal(response.headers.get('location'), origin + '/learn/' + target)
  const sessionCookie = response.headers.getSetCookie().find(c => c.startsWith(googleSessionCookie + '='))
  assert.ok(sessionCookie)
  const session = sessionCookie.split(';')[0].slice(googleSessionCookie.length + 1)
  const learner = await sessions.userID(session)
  assert.ok(learner)
  const idleBefore = (await pool.query('SELECT idle_until FROM google_learner_sessions WHERE user_id=$1', [learner])).rows
  assert.equal(await sessions.userID(session, false), learner)
  assert.deepEqual((await pool.query('SELECT idle_until FROM google_learner_sessions WHERE user_id=$1', [learner])).rows, idleBefore)
  assert.deepEqual((await pool.query('SELECT course_id,revoked_at FROM enrollments WHERE user_id=$1', [learner])).rows, [{course_id: target, revoked_at: null}])
  assert.equal((await callback()).headers.get('location'), origin + '/learn/' + target)
  assert.ok((await Promise.all(Array.from({length: 4}, () => sessions.signIn(claims, null, entry)))).every(r => r.courseId === target))
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM enrollments WHERE user_id=$1', [learner])).rows[0].n, 1)
  assert.equal((await pool.query('SELECT marketing_consent FROM users WHERE id=$1', [learner])).rows[0].marketing_consent, false)
  console.log('PASS PostgreSQL 16: real free callback creates verified identity/session with registration closed, grants only learning slug, repeat/concurrency idempotent, no Masa')

  // Ordinary closed registration remains closed; unverified claims cannot grant.
  assert.deepEqual(await sessions.signIn(identity('ordinary'), null), {reason: 'unknown_email'})
  assert.deepEqual(await sessions.signIn({...identity('unverified'), email_verified: false}, null, entry), {reason: 'unverified'})
  const signed = await sessions.signIn(claims, null)
  assert.ok('session' in signed)
  const cookie = googleSessionCookie + '=' + signed.session
  const post = () => submitFreeEnrollment(new Request(origin + entry + '/submit', {method: 'POST', headers: {origin, cookie, 'content-type': 'application/x-www-form-urlencoded'}, body: 'courseId=' + card + '&userId=4&next=https://foreign.example.invalid'}), async () => payload)
  assert.equal((await post()).headers.get('location'), '/learn/' + target)
  assert.equal((await submitFreeEnrollment(new Request(origin + entry + '/submit', {headers: {origin, cookie}}), async () => payload)).status, 403)
  assert.equal((await submitFreeEnrollment(new Request(origin + entry + '/submit', {method: 'POST', headers: {origin: 'https://foreign.example.invalid', cookie, 'content-type': 'application/x-www-form-urlencoded'}}), async () => payload)).status, 403)
  console.log('PASS authenticated same-origin POST, forged target ignored, foreign POST and GET rejected')

  // Revoke first: the same lock used by students/endpoints.ts serializes grants.
  const revoke = await pool.connect()
  await revoke.query('BEGIN')
  await revoke.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [learner])
  await revoke.query("UPDATE enrollments SET revoked_at=now(),revoked_reason='t76-owned-fixture' WHERE user_id=$1 AND course_id=$2", [learner, target])
  const pending = grant(learner)
  await revoke.query('COMMIT'); revoke.release()
  assert.deepEqual(await pending, {reason: 'revoked'})
  const beforeRevoked = (await pool.query('SELECT revoked_at,revoked_reason FROM enrollments WHERE user_id=$1 AND course_id=$2', [learner, target])).rows
  assert.deepEqual(await sessions.signIn(claims, null, entry), {reason: 'revoked'})
  assert.ok((await post()).headers.get('location').startsWith(entry + '?notice=google_denied'))
  assert.deepEqual((await pool.query('SELECT revoked_at,revoked_reason FROM enrollments WHERE user_id=$1 AND course_id=$2', [learner, target])).rows, beforeRevoked)
  assert.equal(await sessions.canReadCourse(learner, target), false)

  // Grant first, revoke second: UPDATE waits for grant, final state remains revoked.
  const second = await sessions.signIn(identity('ordering-two'), null, entry)
  assert.ok('session' in second)
  const granting = await pool.connect(), revoking = await pool.connect()
  await granting.query('BEGIN')
  assert.deepEqual(await enrollFreeCourse(granting, second.id), {courseId: target})
  await revoking.query('BEGIN')
  const revocation = (async () => {
    await revoking.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [second.id])
    await revoking.query("UPDATE enrollments SET revoked_at=now(),revoked_reason='t76-ordering-two' WHERE user_id=$1 AND course_id=$2", [second.id, target])
    await revoking.query('COMMIT')
  })()
  await granting.query('COMMIT'); await revocation
  granting.release(); revoking.release()
  assert.deepEqual(await grant(second.id), {reason: 'revoked'})
  assert.equal(await sessions.canReadCourse(second.id, target), false)
  console.log('PASS revoked enrollment unchanged; both revoke/grant transaction orderings end revoked')

  // Force the last write to fail: account, grant and session must roll back together.
  const rollback = identity('rollback')
  const faulty = {db: {pool: {connect: async () => {
    const db = await pool.connect()
    return {query: (sql, values) => {if (sql.includes('INSERT INTO google_learner_sessions')) throw new Error('owned-session-failure'); return db.query(sql, values)}, release: () => db.release()}
  }}}}
  await assert.rejects(store(faulty).signIn(rollback, null, entry), /owned-session-failure/)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM users WHERE email=$1', [rollback.email])).rows[0].n, 0)
  process.env.APP_ENV = 'production'
  assert.deepEqual(await sessions.signIn(identity('production'), null, entry), {reason: 'unknown_email'})
  assert.deepEqual(await grant(learner), {reason: 'unavailable'})
  assert.deepEqual(await counts(), before)
  console.log('PASS atomic rollback, production denied, zero email/inbox/event/consent deltas')
} finally {await pool.end()}
