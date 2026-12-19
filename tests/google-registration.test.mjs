import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {resolveLearnerIdentity} from '../auth/learner-identity.ts'
import {learnerReturn} from '../auth/google-config.ts'
import {buildGoogleHandlers} from '../auth/google-handlers.ts'
import {store} from '../auth/google-store.ts'
import {oauthProof} from '../auth/google-tokens.ts'
import {newQaRunID, qaClientConfig, qaExchange, qaMockAuthCode, qaSignInGuard, qaStagingOrigin, qaStagingServiceID, qaVerify} from '../auth/google-qa.ts'

const consent = '/courses/masa-banishima/consent'
const identity = {sub: 'fresh-sub', email: 'fresh@example.invalid', email_verified: true}
function records(rows = []) {
  let creates = 0
  return {
    rows, creates: () => creates,
    async bySubject(sub) { return rows.find(row => row.google_subject === sub) },
    async byEmail(email) { return rows.filter(row => row.email === email) },
    async create(email) {
      creates++
      rows.push({id: rows.length + 1, email, role: 'learner', disabled: false, google_subject: null})
      return rows.at(-1).id
    },
    async bind(id, sub) { rows.find(row => row.id === id).google_subject = sub },
  }
}

test('open registration creates one ordinary learner; repeated subject never creates again', async () => {
  const db = records()
  assert.deepEqual(await resolveLearnerIdentity(identity, db, true), {id: 1})
  assert.deepEqual(await resolveLearnerIdentity(identity, db, true), {id: 1})
  assert.equal(db.creates(), 1)
})

test('closed registration, invalid claims and unsafe existing identities never provision', async () => {
  for (const [claims, rows, open, reason] of [
    [{}, [], false, 'unknown_email'],
    [{email_verified: false}, [], true, 'unverified'],
    [{sub: ''}, [], true, 'unverified'],
    [{email: 'bad'}, [], true, 'unknown_email'],
    [{email: 'a'.repeat(250) + '@example.invalid'}, [], true, 'unknown_email'],
    [{}, [{id: 1, email: identity.email, role: 'admin', disabled: false, google_subject: null}], true, 'inactive_or_admin'],
    [{}, [{id: 1, email: identity.email, role: 'learner', disabled: true, google_subject: null}], true, 'inactive_or_admin'],
    [{}, [{id: 1, email: identity.email, role: 'learner', disabled: false, google_subject: 'rival'}], true, 'already_bound'],
    [{}, [1, 2].map(id => ({id, email: identity.email})), true, 'unknown_email'],
  ]) {
    const db = records(rows)
    assert.deepEqual(await resolveLearnerIdentity({...identity, ...claims}, db, open), {reason})
    assert.equal(db.creates(), 0)
  }
})

test('only canonical relative course consent return paths are accepted', () => {
  assert.equal(learnerReturn(consent), consent)
  assert.equal(learnerReturn('/courses/another-course/consent'), '/courses/another-course/consent')
  for (const path of [consent + '/', consent + '?x=1', consent + '#x', consent + '\n',
    '//example.invalid' + consent, 'https://example.invalid' + consent, consent.replace('/consent', '/%63onsent')]) {
    assert.equal(learnerReturn(path), '/learn')
  }
})

for (const [entry, next] of [['login-first', '/learn'], ['course-first', consent], ['another-course-first', '/courses/another-course/consent']]) {
  test(entry + ': callback resolves an actual fresh identity and returns registration without course access', async t => {
    const prior = process.env.REGISTRATION_OPEN
    process.env.REGISTRATION_OPEN = 'true'
    t.after(() => prior === undefined ? delete process.env.REGISTRATION_OPEN : process.env.REGISTRATION_OPEN = prior)
    const db = records()
    const origin = 'https://example.invalid'
    let pending, nonce
    const handlers = buildGoogleHandlers({
      config: () => ({origin, clientID: 'fixture', clientSecret: 'synthetic-fixture'}),
      audit() {}, exchange: async () => 'synthetic-token',
      verify: async () => ({...identity, aud: 'fixture', nonce}),
      store: async () => ({
        createAttempt: async (browser, state, target) => { pending = {browser, state, next: target, previousHash: null} },
        consumeAttempt: async (browser, state) => {
          if (pending?.browser !== browser || pending.state !== state) return null
          const result = pending; pending = null; return result
        },
        signIn: async claims => {
          const result = await resolveLearnerIdentity(claims, db, true)
          return 'reason' in result ? result : {...result, session: 'synthetic-session'}
        },
        canReadAnyCourse: async () => false,
        canReadCourse: async () => { assert.fail('registration must never be treated as a protected course') },
      }),
    })
    const start = await handlers.attempt(new Request(origin + '/auth/google/attempt?' + new URLSearchParams({next}), {method: 'POST', headers: {origin}}))
    const oauth = new URL(start.headers.get('location'))
    nonce = oauth.searchParams.get('nonce')
    const callback = await handlers.callback(new Request(origin + '/auth/google/callback?' + new URLSearchParams({state: oauth.searchParams.get('state'), code: 'fixture'}), {
      headers: {cookie: start.headers.getSetCookie()[0].split(';')[0]},
    }))
    assert.equal(callback.headers.get('location'), origin + (next === '/learn' ? consent : next))
    assert.equal(db.creates(), 1)
    assert.ok(callback.headers.getSetCookie().some(c => c.startsWith('__Host-tds-google-session=synthetic-session;')))
  })
}

test('canReadAnyCourse through the real store counts only active published enrollments', async () => {
  // Synthetic pool that evaluates the SQL the real store generates against
  // synthetic rows, so the test checks behavior + bindings, not source text.
  const users = [
    {id: 11, role: 'learner', disabled: false, can_preview_drafts: false},
    {id: 12, role: 'learner', disabled: false, can_preview_drafts: true},
    {id: 13, role: 'learner', disabled: false, can_preview_drafts: false},
    {id: 14, role: 'learner', disabled: false, can_preview_drafts: false},
  ]
  const courses = [{id: 101, state: 'published'}, {id: 102, state: 'draft'}]
  const enrollments = [
    {user_id: 11, course_id: 101, revoked_at: null},
    {user_id: 12, course_id: 102, revoked_at: null},
    {user_id: 13, course_id: 101, revoked_at: '2026-12-01T00:00:00Z'},
  ]
  const calls = []
  const pool = {
    async query(sql, params = []) {
      calls.push({sql, params: params.map(value => Array.isArray(value) ? [...value] : value)})
      if (/FROM\s+users\s+u\b/.test(sql)) {
        const user = users.find(row => row.id === params[0])
        if (!user || user.role !== 'learner' || user.disabled || !user.can_preview_drafts) return {rows: []}
        return {rows: enrollments.filter(row => row.user_id === user.id && row.revoked_at === null)
          .filter(row => courses.find(course => course.id === row.course_id)?.state === 'draft')
          .map(row => ({course_id: row.course_id}))}
      }
      if (!/FROM\s+enrollments\s+e\s+JOIN\s+courses\s+c\b/.test(sql)) throw new Error('Unexpected synthetic SQL')
      let joined = enrollments.map(row => ({enrollment: row, course: courses.find(course => course.id === row.course_id)}))
        .filter(row => row.course)
      if (/e\.revoked_at\s+IS\s+NULL/.test(sql)) joined = joined.filter(row => row.enrollment.revoked_at === null)
      if (/e\.user_id\s*=\s*\$1\b/.test(sql)) joined = joined.filter(row => row.enrollment.user_id === params[0])
      if (/c\.id\s*=\s*\$2\b/.test(sql)) joined = joined.filter(row => row.course.id === params[1])
      const preview = sql.match(/c\.state\s*=\s*'draft'\s+AND\s+c\.id\s*=\s*ANY\(\$(\d+)::int\[\]\)/)
      const previewIds = preview && Array.isArray(params[Number(preview[1]) - 1]) ? params[Number(preview[1]) - 1] : []
      const published = /c\.state\s*=\s*'published'/.test(sql)
      joined = joined.filter(row => preview
        ? row.course.state === 'published' || (row.course.state === 'draft' && previewIds.includes(row.course.id))
        : published ? row.course.state === 'published' : true)
      if (/LIMIT\s+1\b/.test(sql)) joined = joined.slice(0, 1)
      return {rows: joined.map(() => ({}))}
    },
  }
  const sessions = store({db: {pool}})
  assert.equal(await sessions.canReadAnyCourse(11), true, 'active published enrollment is accepted')
  assert.equal(await sessions.canReadAnyCourse(12), false, 'draft enrollment does not count even with preview capability')
  assert.equal(await sessions.canReadCourse(12, 102), true, 'fixture preview capability is real for the specific draft course')
  assert.equal(await sessions.canReadAnyCourse(13), false, 'revoked published enrollment is rejected')
  assert.equal(await sessions.canReadAnyCourse(14), false, 'a different user without that enrollment is rejected')

  // The one learner-preview resolution above belongs to canReadCourse only:
  // canReadAnyCourse must stay on the baseline viewer, so it never resolves
  // preview scope and its generated query binds only the user id.
  assert.equal(calls.filter(call => /FROM\s+users\s+u\b/.test(call.sql)).length, 1,
    'canReadAnyCourse must not resolve learner preview scope')
  const anyCourseCalls = calls.filter(call => /FROM\s+enrollments\s+e\s+JOIN\s+courses\s+c\b/.test(call.sql)
    && !/c\.id\s*=\s*\$2\b/.test(call.sql))
  assert.equal(anyCourseCalls.length, 4, 'canReadAnyCourse issues exactly one query per call')
  for (const [index, call] of anyCourseCalls.entries()) {
    assert.deepEqual(call.params, [[11, 12, 13, 14][index]],
      'only the bound user id is passed; baseline visibility appends no preview scope')
    assert.doesNotMatch(call.sql, /ANY\(\$/, 'baseline visibility must not add a draft-preview scope')
  }
})

test('course registration wiring preserves closed guard and prefills authenticated email', () => {
  const page = readFileSync(new URL('../app/(landing)/courses/masa-banishima/consent/page.tsx', import.meta.url), 'utf8')
  assert.ok(page.indexOf('if (!isRegistrationOpen())') < page.indexOf('if (googleConfig())'))
  assert.match(page, /next: googleRegistrationPath/)
  assert.match(page, /user.role !== 'learner'/)
  assert.match(page, /defaultValue=\{learnerEmail\}/)
})

test('QA seam runs the real attempt/callback/nonce/session path without network and is idempotent', async t => {
  const keys = ['APP_ENV', 'QA_GOOGLE_MOCK_ENABLED', 'EMAIL_TRANSPORT', 'EMAIL_CAPTURE_DIR', 'RENDER_SERVICE_ID',
    'RENDER_EXTERNAL_HOSTNAME', 'SERVER_URL', 'PAYLOAD_SECRET']
  const prior = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  Object.assign(process.env, {
    APP_ENV: 'staging', QA_GOOGLE_MOCK_ENABLED: 'true', EMAIL_TRANSPORT: 'capture',
    EMAIL_CAPTURE_DIR: '/tmp/kod134-qa-capture', RENDER_SERVICE_ID: qaStagingServiceID,
    RENDER_EXTERNAL_HOSTNAME: 'course-hub-private-preview.onrender.com', PAYLOAD_SECRET: 'synthetic-qa-secret',
  })
  delete process.env.SERVER_URL
  t.after(() => {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key]
      else process.env[key] = prior[key]
    }
  })
  const origin = qaStagingOrigin
  const cfg = qaClientConfig()
  assert.equal(cfg.origin, origin)
  const runID = newQaRunID()
  const db = records()
  let pending, realExchange = 0, realVerify = 0, sent = 0
  const priorFetch = globalThis.fetch
  globalThis.fetch = async () => { sent++; throw new Error('network forbidden') }
  t.after(() => { globalThis.fetch = priorFetch })
  const handlers = buildGoogleHandlers({
    config: () => cfg,
    audit() {},
    exchange: (code, verifier, config) => qaExchange(code, verifier, config, async () => { realExchange++; return 'real-token' }),
    verify: (credential, aud) => qaVerify(credential, aud, async () => { realVerify++; return {sub: 'real'} }),
    store: async () => ({
      createAttempt: async (browser, state, next) => { pending = {browser, state, next} },
      consumeAttempt: async (browser, state) => {
        if (pending?.browser !== browser || pending.state !== state) return null
        const result = pending; pending = null; return {...result, previousHash: null}
      },
      signIn: async identity => {
        const refusal = await qaSignInGuard(identity, async email =>
          db.rows.filter(row => row.email === email).map(({id, role, disabled, google_subject}) => ({id, role, disabled, google_subject})))
        if (refusal) return refusal
        const result = await resolveLearnerIdentity(identity, db, true)
        return 'reason' in result ? result : {...result, session: 'synthetic-session'}
      },
      canReadAnyCourse: async () => false,
      canReadCourse: async () => { assert.fail('registration must never be treated as a protected course') },
    }),
  })
  const start = await handlers.attempt(new Request(origin + '/auth/google/attempt?' + new URLSearchParams({next: consent}), {method: 'POST', headers: {origin}}))
  const oauth = new URL(start.headers.get('location'))
  const state = oauth.searchParams.get('state')
  const cookie = start.headers.getSetCookie()[0].split(';')[0]
  const callback = () => handlers.callback(new Request(origin + '/auth/google/callback?' + new URLSearchParams({
    state, code: qaMockAuthCode(runID, 'login', state),
  }), {headers: {cookie}}))
  const first = await callback()
  assert.equal(first.headers.get('location'), origin + consent)
  assert.equal(db.creates(), 1)
  assert.equal(realExchange, 0)
  assert.equal(realVerify, 0)
  assert.equal(sent, 0)
  // The attempt was consumed: replaying the same state cannot create or link again.
  assert.match((await callback()).headers.get('location'), /notice=google_retry$/)
  assert.equal(db.creates(), 1)

  // Disabled seam: a mock-prefixed value is rejected, never sent to the real dependency.
  delete process.env.QA_GOOGLE_MOCK_ENABLED
  const {verifier} = oauthProof(state, cfg.clientSecret)
  await assert.rejects(qaExchange(qaMockAuthCode(runID, 'course', state), verifier, cfg, async () => { realExchange++; return 'real-token' }))
  await assert.rejects(qaVerify('kod134-qa-token.login.' + runID + '.' + 'N'.repeat(43), cfg.clientID, async () => { realVerify++; return {sub: 'real'} }))
  assert.equal(realExchange, 0)
  assert.equal(realVerify, 0)
})
