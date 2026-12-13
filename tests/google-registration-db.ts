import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {store} from '../auth/google-store'
import {buildGoogleHandlers} from '../auth/google-handlers'
import {googleSessionCookie} from '../auth/google-tokens'
import {parseConsentForm} from '../landing/consent-parse'
import {redeemFullDiscountCoupon} from '../landing/redeem'
import {enrollStudent} from '../students/postgres'
import {mkdtemp, readdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {captureProvider} from '../emails/capture'
import {renderEmail} from '../emails/render'
import {derivedQaIdentity, newQaRunID, qaSignInGuard} from '../auth/google-qa'

// Runs only against the disposable migrated proof database, with synthetic fixtures.
const payload = await getPayload({config})
const db = payload.db.pool
const sessions = store(payload)
const consent = '/courses/masa-banishima/consent'
const origin = 'https://test.example.invalid'
const stamp = Date.now().toString(36)
const originalOpen = process.env.REGISTRATION_OPEN
const auth = async (session: string) => payload.auth({headers: new Headers({cookie: googleSessionCookie + '=' + session})})
const identity = (label: string) => ({sub: 'regopen-' + label + '-' + stamp, email: `regopen-${label}-${stamp}@example.invalid`, email_verified: true})
try {
  process.env.REGISTRATION_OPEN = 'true'
  const course = await payload.create({collection: 'courses', data: {
    title: 'Synthetic Google registration', slug: 'masa-banishima', format: 'video', state: 'draft',
  }})
  await payload.create({collection: 'lessons', data: {
    course: course.id, title: 'Synthetic lesson', position: 1, state: 'published',
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  await db.query(`INSERT INTO coupons(code,course_id,max_uses,uses,active) VALUES ('REGOPENQA',$1,10,0,true)`, [course.id])
  const failures: Error[] = []
  for (const [label, next] of [['login-first', '/learn'], ['course-first', consent]]) {
    try {
      const claims = identity(label)
      let nonce: string | null = null
      const handlers = buildGoogleHandlers({
        config: () => ({origin, clientID: 'synthetic-client', clientSecret: 'synthetic-secret'}),
        store: async () => sessions,
        audit() {},
        exchange: async () => 'synthetic-token',
        verify: async () => ({...claims, aud: 'synthetic-client', nonce}),
      })
      const start = await handlers.attempt(new Request(origin + '/auth/google/attempt?' + new URLSearchParams({next}), {
        method: 'POST', headers: {origin},
      }))
      const oauth = new URL(start.headers.get('location')!)
      nonce = oauth.searchParams.get('nonce')
      const callbackRequest = () => new Request(origin + '/auth/google/callback?' + new URLSearchParams({state: oauth.searchParams.get('state')!, code: 'synthetic-code'}), {
        headers: {cookie: start.headers.getSetCookie()[0].split(';')[0]},
      })
      const response = await handlers.callback(callbackRequest())
      assert.equal(response.headers.get('location'), origin + consent, label + ': fresh Google callback reaches consent')
      const cookie = response.headers.getSetCookie().find(value => value.startsWith(googleSessionCookie + '='))!
      assert.ok(cookie, label + ': issued a learner session')
      const session = cookie.split(';')[0].slice(googleSessionCookie.length + 1)
      const learner = (await auth(session)).user!
      assert.ok(learner, label + ': actual Payload strategy authenticates')
      assert.equal(learner.role, 'learner')
      assert.equal(learner.testUser, false)
      assert.equal(await sessions.canReadCourse(learner.id, course.id), false)
      assert.equal((await db.query('SELECT count(*)::int AS n FROM enrollments WHERE user_id=$1', [learner.id])).rows[0].n, 0)
      const row = (await db.query('SELECT marketing_consent, hash FROM users WHERE id=$1', [learner.id])).rows[0]
      assert.equal(row.marketing_consent, false)
      assert.equal(row.hash, null)
      const data = new FormData()
      for (const [key, value] of Object.entries({safety: 'on', firstName: 'Synthetic', lastName: 'Learner', email: claims.email, scholarshipCode: 'REGOPENQA'})) data.set(key, value)
      const parsed = parseConsentForm(data)
      assert.ok(parsed.ok)
      if (!parsed.ok) throw new Error('Synthetic form rejected')
      assert.equal(parsed.value.marketingOptIn, false)
      const fields = {...parsed.value, scholarshipCode: 'REGOPENQA'}
      assert.equal((await redeemFullDiscountCoupon({...fields, scholarshipCode: 'INVALIDQA'}, new Headers(), db)).ok, false)
      assert.equal(await sessions.canReadCourse(learner.id, course.id), false)
      assert.equal((await redeemFullDiscountCoupon(fields, new Headers(), db)).ok, true)
      assert.equal((await redeemFullDiscountCoupon(fields, new Headers(), db)).ok, true)
      assert.equal((await auth(session)).user?.id, learner.id)
      assert.equal(await sessions.canReadCourse(learner.id, course.id), true)
      const counts = await db.query(`SELECT
        (SELECT count(*)::int FROM users WHERE email=$1) AS users,
        (SELECT count(*)::int FROM enrollments WHERE user_id=$2 AND course_id=$3) AS enrollments,
        (SELECT count(*)::int FROM coupon_redemptions WHERE user_id=$2) AS redemptions`, [claims.email, learner.id, course.id])
      assert.deepEqual(counts.rows[0], {users: 1, enrollments: 1, redemptions: 1})
      assert.equal((await handlers.callback(callbackRequest())).headers.get('location'), origin + '/login?notice=google_retry')
      console.log('PASS ' + label + ': real callback, account, session, consent parser, coupon idempotency and course access')
    } catch (error) {
      console.error('FAIL ' + label + ': ' + (error as Error).message)
      failures.push(error as Error)
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Fresh Google entry-point regressions failed')
  assert.equal((await db.query('SELECT uses FROM coupons WHERE course_id=$1 AND code=$2', [course.id, 'REGOPENQA'])).rows[0].uses, 2)

  // canReadAnyCourse decides login-first routing to consent, so only an active
  // published enrollment may count: draft-preview access to a specific course
  // must not count as having a readable published course.
  const draftCourse = await payload.create({collection: 'courses', data: {
    title: 'Synthetic draft for published-only routing', slug: 'regopen-draft-' + stamp, format: 'video', state: 'draft',
  }})
  const publishedId = (await enrollStudent(db, {email: `regopen-published-${stamp}@example.invalid`, name: 'Synthetic published learner', source: 'other', courseIds: [course.id]})).studentId
  const draftId = (await enrollStudent(db, {email: `regopen-draft-${stamp}@example.invalid`, name: 'Synthetic draft learner', source: 'other', courseIds: [draftCourse.id]})).studentId
  const otherId = (await enrollStudent(db, {email: `regopen-other-${stamp}@example.invalid`, name: 'Synthetic other learner', source: 'other', courseIds: []})).studentId
  assert.ok(publishedId)
  assert.ok(draftId)
  assert.ok(otherId)
  assert.equal(await sessions.canReadAnyCourse(publishedId), true, 'active published enrollment counts for routing')
  assert.equal(await sessions.canReadAnyCourse(otherId), false, 'different user without the published enrollment does not count')
  await db.query('UPDATE users SET can_preview_drafts=true WHERE id=$1', [draftId])
  assert.equal(await sessions.canReadCourse(draftId, draftCourse.id), true, 'draft preview capability grants the specific draft course')
  assert.equal(await sessions.canReadAnyCourse(draftId), false, 'draft preview enrollment does not count as a published course for routing')
  await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2', [publishedId, course.id])
  assert.equal(await sessions.canReadAnyCourse(publishedId), false, 'revoked published enrollment does not count')
  console.log('PASS canReadAnyCourse is published-only: draft preview, revoked and different-user enrollments rejected')

  const concurrent = identity('concurrent')
  const simultaneous = await Promise.all(Array.from({length: 4}, () => sessions.signIn(concurrent, null)))
  assert.ok(simultaneous.every(result => 'session' in result))
  assert.equal(new Set(simultaneous.map(result => 'id' in result ? result.id : null)).size, 1)
  const rival = identity('rival')
  const competing = await Promise.all([sessions.signIn(rival, null), sessions.signIn({...rival, sub: rival.sub + '-other'}, null)])
  assert.equal(competing.filter(result => 'session' in result).length, 1)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE email=$1', [rival.email])).rows[0].n, 1)

  const racing = identity('student-race')
  await Promise.all([
    sessions.signIn(racing, null),
    enrollStudent(db, {email: racing.email, name: 'Synthetic existing student', courseIds: [], source: 'other'}),
  ])
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE email=$1', [racing.email])).rows[0].n, 1)
  const invited = identity('precreated')
  const precreated = await enrollStudent(db, {email: invited.email, name: 'Synthetic invite', courseIds: [course.id], source: 'other'})
  process.env.REGISTRATION_OPEN = 'false'
  const bound = await sessions.signIn(invited, null)
  assert.ok('session' in bound)
  if ('session' in bound) assert.equal(bound.id, precreated.studentId)
  assert.deepEqual(await sessions.signIn(identity('closed'), null), {reason: 'unknown_email'})
  process.env.REGISTRATION_OPEN = 'true'
  // Force a session-write failure through the real store to prove provisioning rolls back.
  const rollback = identity('rollback')
  const faultyPayload = {db: {pool: {connect: async () => {
    const connection = await db.connect()
    return {
      query: (sql: string, values?: unknown[]) => {
        if (sql.includes('INSERT INTO google_learner_sessions')) throw new Error('Synthetic session failure')
        return connection.query(sql, values)
      },
      release: () => connection.release(),
    }
  }}}} as unknown as typeof payload
  await assert.rejects(store(faultyPayload).signIn(rollback, null), /Synthetic session failure/)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE email=$1', [rollback.email])).rows[0].n, 0)
  // QA seam: real identity/session creation on the disposable database, exact
  // run-owned repeat, link refusal, and the capture transport writing once.
  // The canonical welcome template itself is rendered by the staging fixture;
  // this disposable test proves the identity/session/capture plumbing only.
  const qaRun = newQaRunID()
  const qaLogin = derivedQaIdentity(qaRun, 'login')
  const qaFirst = await sessions.signIn(qaLogin, null)
  if (!('session' in qaFirst)) throw new Error('QA seam did not create a session')
  const qaLearnerId = qaFirst.id
  const qaAgain = await sessions.signIn(qaLogin, null)
  assert.ok('session' in qaAgain)
  if ('session' in qaAgain) assert.equal(qaAgain.id, qaLearnerId)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE email=$1', [qaLogin.email])).rows[0].n, 1)
  const qaRows = async (email: string) => (await db.query('SELECT id, role, disabled, google_subject FROM users WHERE lower(btrim(email))=$1 ORDER BY id LIMIT 2', [email])).rows
  assert.equal(await qaSignInGuard(qaLogin, qaRows), null, 'exact run-owned binding may sign in again')
  assert.deepEqual(await qaSignInGuard(qaLogin, async () => [{id: qaLearnerId, role: 'learner', disabled: false, google_subject: 'rival-subject'}]), {reason: 'already_bound'})
  assert.deepEqual(await qaSignInGuard({...qaLogin, sub: 'chosen-subject'}, qaRows), {reason: 'unverified'})
  const captureDir = await mkdtemp(path.join(process.env.TMPDIR || tmpdir(), 'kod134-qa-capture-'))
  try {
    const provider = captureProvider({directory: captureDir})
    const courseURL = origin + '/learn/' + course.id
    const rendered = renderEmail({subject: 'QA welcome check', body: 'Synthetic QA welcome body.', ctaLabel: 'Continue', ctaUrl: courseURL}, {
      firstName: 'QA', courseTitle: 'Synthetic QA course', courseUrl: courseURL, unsubscribeUrl: origin + '/emails/unsubscribe',
    })
    const result = await provider.send({to: {email: String(qaLogin.email), name: 'QA Learner'}, subject: rendered.subject, html: rendered.html, text: rendered.text, unsubscribeUrl: origin + '/emails/unsubscribe', idempotencyKey: 'kod134-qa-welcome-' + qaRun, tags: []})
    assert.equal(result.ok, true)
    assert.equal((await readdir(captureDir)).length, 1)
  } finally {
    // Rule-17 exemption: only the job-owned temporary directory created above.
    await rm(captureDir, {recursive: true, force: true})
  }
  console.log('PASS QA seam: one real learner/session, exact repeat, link refusal, capture count=1')

  // Retain every fixture; free the canonical slug for the later existing proof.
  await db.query('UPDATE courses SET slug=$1 WHERE id=$2', ['regopen-proof-' + stamp, course.id])
  console.log('PASS registration concurrency, pre-created learner with registration closed, no partial account on session failure')
} finally {
  if (originalOpen === undefined) delete process.env.REGISTRATION_OPEN
  else process.env.REGISTRATION_OPEN = originalOpen
  await payload.destroy()
}
