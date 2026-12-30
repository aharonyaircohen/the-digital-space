import {legacyOfferingFixture} from './legacy-offering-fixture.ts'
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {store} from '../auth/google-store'
import {buildGoogleHandlers} from '../auth/google-handlers'
import {googleSessionCookie} from '../auth/google-tokens'
import {parseConsentForm} from '../landing/consent-parse'
import {redeemFullDiscountCoupon} from '../landing/redeem'
import {enrollStudent} from '../students/postgres'
import {mkdtemp, readdir, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {captureProvider, readCaptureConfig} from '../emails/capture'
import {readEmailConfig, type EmailConfig} from '../emails/config'
import {workEmails} from '../emails/worker'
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
  // This existing consent/coupon journey represents a pre-expansion legacy course.
  const historical = await legacyOfferingFixture({title:'Synthetic Google registration',slug:'masa-banishima',announcedDates:{startsAt:'2027-01-01T18:00:00Z',endsAt:'2027-01-07T20:00:00Z'}})
  const course = await payload.findByID({collection:'courses',id:historical.id})
  await payload.create({collection: 'lessons', data: {
    course: course.id, title: 'Synthetic lesson', position: 1, state: 'published',
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  await db.query(`INSERT INTO coupons(code,course_id,max_uses,uses,active) VALUES ('REGOPENQA',$1,10,0,true)`, [course.id])
  const welcomeFlows: Array<{label: string; claims: ReturnType<typeof identity>; learnerId: number}> = []
  // Approved before the learners enroll below, so the first worker run is a real
  // new-enrollment welcome rather than a manual send.
  const welcomeTemplate = await payload.create({collection: 'course-emails', overrideAccess: true, data: {
    course: course.id, key: 'welcome', title: 'Synthetic welcome', trigger: 'enrollment', status: 'approved',
    subject: 'Welcome to {{courseTitle}}', body: 'Synthetic welcome body for {{courseTitle}}.', ctaLabel: 'Continue', ctaUrl: '{{courseUrl}}',
  }})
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
      welcomeFlows.push({label, claims, learnerId: learner.id})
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

  // Welcome regression: the real registration/course-linking flows above must
  // produce exactly one welcome through the real worker and capture transport,
  // and signing the same learner in again must not produce another. The process
  // environment stays on EMAIL_SENDING_ENABLED=false; the enabled config below is
  // a test-only driver for the scoped allowlist, never an operational setting.
  type CaptureRecord = {to?: {email?: string}; subject?: string; html?: string; text?: string; templateKey?: string; tags?: string[]; unsubscribeUrl?: string}
  const welcomeEnv = ['APP_ENV', 'EMAIL_TRANSPORT', 'EMAIL_CAPTURE_DIR', 'EMAIL_SENDING_ENABLED', 'EMAIL_PROVIDER', 'BREVO_API_KEY'] as const
  const savedWelcomeEnv = Object.fromEntries(welcomeEnv.map(name => [name, process.env[name]]))
  const captureDir = await mkdtemp(path.join(process.env.TMPDIR || tmpdir(), 'kod134-welcome-capture-'))
  try {
    process.env.APP_ENV = 'local'
    process.env.EMAIL_TRANSPORT = 'capture'
    process.env.EMAIL_CAPTURE_DIR = captureDir
    process.env.EMAIL_SENDING_ENABLED = 'false'
    delete process.env.EMAIL_PROVIDER
    delete process.env.BREVO_API_KEY
    // The production marker keeps refusing capture; the local marker is scoped to this block.
    assert.throws(() => readCaptureConfig({...process.env, APP_ENV: 'production'}), /not allowed in production/)
    const capture = readCaptureConfig()
    assert.ok(capture)
    assert.equal(capture.directory, captureDir)
    const linkSecret = 'synthetic-welcome-link-secret-0123456789'
    const captured = async () => (await readdir(captureDir)).filter(name => name.endsWith('.json'))
    const records = async (): Promise<CaptureRecord[]> => Promise.all((await captured()).map(async name =>
      JSON.parse(await readFile(path.join(captureDir, name), 'utf8')) as CaptureRecord))
    for (const flow of welcomeFlows) {
      const scoped: EmailConfig = {enabled: true, provider: 'log', allowlist: [flow.claims.email], linkSecret, serverURL: origin, allowedTypes: ['enrollment-confirmation'], enrollmentCutoff: new Date(0)}
      const before = (await captured()).length
      // Disabled first: the real capture provider is never reached.
      const disabled = readEmailConfig()
      assert.equal(disabled.enabled, false)
      assert.equal(disabled.transport, 'capture')
      assert.equal((await workEmails(db, disabled, captureProvider(capture))).disabled, true, flow.label + ': disabled worker')
      assert.equal((await captured()).length, before, flow.label + ': disabled config must not capture')
      // Only the explicit test-local enabled config drives the scoped worker.
      await workEmails(db, scoped, captureProvider(capture))
      const mine = (await records()).filter(record => record.to?.email === flow.claims.email)
      assert.equal(mine.length, 1, flow.label + ': one welcome')
      const [record] = mine
      assert.equal(record.subject, 'Welcome to ' + course.title)
      assert.equal(record.templateKey, 'welcome')
      assert.deepEqual(record.tags, ['course-' + course.id, 'welcome'])
      assert.ok(record.text?.includes('Synthetic welcome body for ' + course.title))
      assert.ok(record.text?.includes(origin + '/learn/' + course.id))
      assert.match(record.html ?? '', /dir="rtl"/)
      assert.ok(record.unsubscribeUrl?.startsWith(origin + '/emails/unsubscribe?u='))
      const again = await sessions.signIn(flow.claims, null)
      assert.ok('session' in again, flow.label + ': repeated sign-in')
      if ('session' in again) assert.equal(again.id, flow.learnerId, flow.label + ': same learner ID')
      await workEmails(db, scoped, captureProvider(capture))
      assert.equal((await records()).filter(item => item.to?.email === flow.claims.email).length, 1, flow.label + ': no duplicate welcome')
      assert.deepEqual((await db.query(`SELECT count(*)::int AS n, min(status) AS status FROM email_sends
        WHERE user_id=$1 AND course_email_id=$2`, [flow.learnerId, welcomeTemplate.id])).rows[0], {n: 1, status: 'sent'})
    }
    console.log('PASS welcome: real registration/course-link dispatches one captured welcome; disabled config captures none; repeat sign-in keeps the same ID and no duplicate')
  } finally {
    for (const [name, value] of Object.entries(savedWelcomeEnv)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    // Later proofs share this DB and run an unscoped worker. Retain our fixture
    // as a draft so subsequent learners cannot receive this test's welcome.
    await payload.update({collection: 'course-emails', id: welcomeTemplate.id, overrideAccess: true, data: {status: 'draft'}})
    assert.deepEqual((await db.query('SELECT status FROM course_emails WHERE id=$1', [welcomeTemplate.id])).rows, [{status: 'draft'}])
    // Rule-17 exemption: only the job-owned temporary directory created above.
    await rm(captureDir, {recursive: true, force: true})
  }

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
  // run-owned repeat and link refusal. Welcome dispatch through the real worker
  // and capture transport is proven above, not by a manual provider.send here.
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
  console.log('PASS QA seam: one real learner/session, exact repeat, link refusal')

  // Retain every fixture; free the canonical slug for the later existing proof.
  await db.query('UPDATE courses SET slug=$1 WHERE id=$2', ['regopen-proof-' + stamp, course.id])
  console.log('PASS registration concurrency, pre-created learner with registration closed, no partial account on session failure')
} finally {
  if (originalOpen === undefined) delete process.env.REGISTRATION_OPEN
  else process.env.REGISTRATION_OPEN = originalOpen
  await payload.destroy()
}
