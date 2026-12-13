import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {httpRegistration, verifiedDatabaseHosts} from '../ops/qa/google-registration-fixture.ts'
import {oauthProof} from '../auth/google-tokens.ts'
import {googleConfig} from '../auth/google-config.ts'
import {buildGoogleHandlers} from '../auth/google-handlers.ts'
import {
  derivedQaIdentity, isQaMockCode, isQaMockToken, maskQaEmail, newQaRunID,
  qaExchange, qaVerify, qaEntries, qaExchangeMockCode, qaGoogleSeam, qaMockAuthCode, qaSignInGuard,
  qaStagingOrigin, qaStagingServiceID, qaVerifyMockCredential,
} from '../auth/google-qa.ts'

const require = createRequire(import.meta.url)
const gate = require('../ops/qa/chi9-post-deploy-gate.cjs')

const secret = 'synthetic-qa-secret'
const staging = {
  APP_ENV: 'staging',
  QA_GOOGLE_MOCK_ENABLED: 'true',
  EMAIL_TRANSPORT: 'capture',
  EMAIL_CAPTURE_DIR: '/tmp/kod134-qa-capture',
  RENDER_SERVICE_ID: qaStagingServiceID,
  RENDER_EXTERNAL_HOSTNAME: 'course-hub-private-preview.onrender.com',
  PAYLOAD_SECRET: secret,
}
const enabled = env => Boolean(qaGoogleSeam({...staging, ...env}))

test('enablement matrix fails closed on every marker and never uses NODE_ENV', () => {
  assert.equal(enabled({}), true)
  assert.equal(enabled({NODE_ENV: 'production'}), true, 'staging with production Node mode still enables')
  for (const [label, env] of [
    ['app-env-production', {APP_ENV: 'production'}],
    ['app-env-unset', {APP_ENV: undefined}],
    ['flag-off', {QA_GOOGLE_MOCK_ENABLED: 'false'}],
    ['flag-missing', {QA_GOOGLE_MOCK_ENABLED: undefined}],
    ['flag-not-exact', {QA_GOOGLE_MOCK_ENABLED: 'TRUE'}],
    ['service-missing', {RENDER_SERVICE_ID: undefined}],
    ['service-unknown', {RENDER_SERVICE_ID: 'srv-unknown'}],
    ['service-production', {RENDER_SERVICE_ID: 'srv-dc5t55s9v7es73btkb3g'}],
    ['host-missing', {RENDER_EXTERNAL_HOSTNAME: undefined}],
    ['host-production', {RENDER_EXTERNAL_HOSTNAME: 'gameofcreation.tech'}],
    ['host-production-subdomain', {RENDER_EXTERNAL_HOSTNAME: 'app.gameofcreation.tech'}],
    ['server-production', {SERVER_URL: 'https://gameofcreation.tech/'}],
    ['server-contradicts-render', {SERVER_URL: 'https://course-hub-private-preview.onrender.com/', RENDER_EXTERNAL_HOSTNAME: 'gameofcreation.tech'}],
    ['server-not-origin', {SERVER_URL: 'https://course-hub-private-preview.onrender.com/path'}],
    ['server-http', {SERVER_URL: 'http://course-hub-private-preview.onrender.com/'}],
    ['capture-missing', {EMAIL_TRANSPORT: undefined}],
    ['capture-relative', {EMAIL_CAPTURE_DIR: 'relative/path'}],
    ['capture-brevo', {EMAIL_PROVIDER: 'brevo'}],
    ['capture-key', {BREVO_API_KEY: 'synthetic'}],
  ]) {
    assert.equal(enabled(env), false, label)
  }
})

test('a present real credential is never downgraded to the QA seam', () => {
  assert.equal(googleConfig({...staging}).clientID, 'kod134-qa-client')
  // Incomplete or invalid real credentials refuse instead of returning the synthetic client.
  assert.equal(googleConfig({...staging, GOOGLE_CLIENT_ID: 'real'}), null)
  assert.equal(googleConfig({...staging, GOOGLE_CLIENT_ID: 'real', GOOGLE_CLIENT_SECRET: 'present'}), null)
  assert.equal(googleConfig({...staging, GOOGLE_CLIENT_ID: 'real', GOOGLE_CLIENT_SECRET: 'present', SERVER_URL: 'not-a-url'}), null)
  assert.equal(googleConfig({...staging, GOOGLE_CLIENT_ID: 'real', GOOGLE_CLIENT_SECRET: 'present', SERVER_URL: 'https://example.invalid'}).clientID, 'real')
})

test('mock code is bounded, PKCE-bound and yields the attempt nonce', () => {
  const runID = 'a'.repeat(32)
  const state = 'S'.repeat(43)
  const code = qaMockAuthCode(runID, 'login', state)
  assert.equal(isQaMockCode(code), true)
  const {nonce, verifier} = oauthProof(state, secret)
  const token = qaExchangeMockCode(code, verifier, {clientSecret: secret})
  assert.equal(isQaMockToken(token), true)
  const claims = qaVerifyMockCredential(token, 'kod134-qa-client')
  assert.equal(claims.nonce, nonce)
  assert.equal(maskQaEmail(claims.email), 'ko***@example.invalid')
  assert.equal(claims.sub, derivedQaIdentity(runID, 'login').sub)
  // Wrong verifier, wrong prefix, unbounded input and wrong audience are refused.
  assert.equal(qaExchangeMockCode(code, oauthProof(state, 'other').verifier, {clientSecret: secret}), null)
  assert.equal(qaExchangeMockCode(code.replace('kod134-qa-code', 'other'), verifier, {clientSecret: secret}), null)
  assert.equal(qaExchangeMockCode(code + '.' + 'x'.repeat(5000), verifier, {clientSecret: secret}), null)
  assert.equal(qaVerifyMockCredential(token.replace('kod134-qa-token', 'other'), 'kod134-qa-client'), null)
  assert.notEqual(qaVerifyMockCredential(token, 'kod134-qa-client').nonce, oauthProof('U'.repeat(43), secret).nonce)
})

test('mock helpers make zero network sends', async () => {
  let sent = 0
  const prior = globalThis.fetch
  globalThis.fetch = async () => { sent++; throw new Error('network forbidden') }
  try {
    const runID = newQaRunID()
    const state = 'T'.repeat(43)
    const {verifier} = oauthProof(state, secret)
    const token = qaExchangeMockCode(qaMockAuthCode(runID, 'course', state), verifier, {clientSecret: secret})
    qaVerifyMockCredential(token, 'kod134-qa-client')
    assert.equal(sent, 0)
  } finally { globalThis.fetch = prior }
})

test('guard refuses unrelated, admin, disabled, protected and caller-chosen identities', async () => {
  const runID = 'b'.repeat(32)
  const identity = derivedQaIdentity(runID, 'login')
  const learner = {id: 7, role: 'learner', disabled: false, google_subject: identity.sub}
  assert.equal(await qaSignInGuard(identity, async () => []), null, 'fresh identity may register')
  assert.equal(await qaSignInGuard(identity, async () => [learner]), null, 'exact run-owned binding may sign in again')
  for (const [label, row] of [
    ['other-subject', {...learner, google_subject: 'someone-else'}],
    ['admin', {...learner, role: 'admin'}],
    ['disabled', {...learner, disabled: true}],
    ['protected-user-4', {...learner, id: 4}],
  ]) {
    assert.deepEqual(await qaSignInGuard(identity, async () => [row]), {reason: 'already_bound'}, label)
  }
  assert.deepEqual(await qaSignInGuard(identity, async () => [learner, {...learner, id: 8}]), {reason: 'unknown_email'})
  assert.deepEqual(await qaSignInGuard({...identity, email: 'chosen@example.invalid'}, async () => []), {reason: 'unverified'})
  assert.deepEqual(await qaSignInGuard({...identity, sub: 'chosen'}, async () => []), {reason: 'unverified'})
  assert.deepEqual(await qaSignInGuard({...identity, email_verified: false}, async () => []), {reason: 'unverified'})
})

test('entries are fixed and run ids are fresh', () => {
  assert.deepEqual([...qaEntries], ['login', 'course'])
  assert.notEqual(newQaRunID(), newQaRunID())
  assert.equal(qaStagingOrigin, 'https://course-hub-private-preview.onrender.com')
})

test('offline gate contract exports the QA integration point it is tested through', () => {
  assert.equal(typeof gate.runGate, 'function')
  assert.equal(typeof gate.checkLiveOrigin, 'function')
  assert.equal(gate.checkLiveOrigin({target: 'staging', baseUrl: qaStagingOrigin}).ok, true)
  assert.equal(gate.checkLiveOrigin({target: 'staging', baseUrl: 'https://example.invalid'}).ok, false)
})

// In-memory browser double for the shared registration case: no browser,
// network or database. Each interception gets a unique state so the callback
// must use the URL captured for that sign-in, never a stale earlier one.
function offlineRegistrationBrowser(origin, runID) {
  const log = {authorizeStates: [], callbackStates: [], screenshots: 0}
  let callbackCount = 0
  let currentEntry = 'login'
  const browser = {
    async newContext() {
      let routeHandler = async () => {}
      const waiters = []
      let current = new URL(origin + '/')
      const settle = () => {
        for (const waiter of [...waiters]) {
          if (!waiter.predicate(current)) continue
          waiters.splice(waiters.indexOf(waiter), 1)
          waiter.resolve()
        }
      }
      const navigate = value => { current = new URL(value); settle() }
      const waitForURL = async predicate => {
        if (predicate(current)) return
        await new Promise(resolve => waiters.push({predicate, resolve}))
      }
      const locator = selector => {
        const element = {
          first() { return element },
          async click() {
            if (selector === 'a.save-spot') return navigate(origin + '/login')
            if (selector.startsWith('form[action^="/auth/google/attempt"]')) {
              const state = String(log.authorizeStates.length + 1).padStart(3, '0') + 'S'.repeat(40)
              log.authorizeStates.push(state)
              const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth')
              authorize.searchParams.set('redirect_uri', origin + '/auth/google/callback')
              authorize.searchParams.set('state', state)
              return routeHandler({request: () => ({url: () => authorize.toString()}), abort() {}})
            }
            if (selector.includes('button[type="submit"]')) return navigate(origin + '/learn/101')
          },
          async inputValue() { return `kod134-qa-${currentEntry}-${runID}@example.invalid` },
          async check() {}, async fill() {}, async isChecked() { return false }, async uncheck() {},
        }
        return element
      }
      const page = {
        url: () => current.toString(),
        waitForURL,
        locator,
        async goto(value) {
          const target = new URL(value)
          if (target.pathname === '/auth/google/callback') {
            const params = new URLSearchParams(target.search)
            log.callbackStates.push(params.get('state'))
            currentEntry = String(params.get('code')).split('.')[1]
            callbackCount++
            navigate(callbackCount <= 2 ? origin + '/courses/masa-banishima/consent' : origin + '/learn/101')
            return {status: () => 200}
          }
          navigate(target)
          return {status: () => target.pathname.startsWith('/learn/') ? 403 : 200}
        },
        async setViewportSize() {},
        async screenshot() { log.screenshots++ },
        async evaluate() {},
      }
      return {
        async route(_pattern, handler) { routeHandler = handler },
        async newPage() { return page },
        async cookies() { return [] },
        async close() {},
      }
    },
  }
  return {browser, log}
}

test('offline registration case drives each intercepted authorize URL into its own callback', async () => {
  const registration = require('../ops/qa/google-registration.cjs')
  const runID = 'e'.repeat(32)
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kod134-registration-offline-'))
  const {browser, log} = offlineRegistrationBrowser(registration.QA_ORIGIN, runID)
  const result = await registration.runGoogleRegistrationCase({
    browser, origin: registration.QA_ORIGIN, runID, courseID: 101, outDir, target: 'staging',
  })
  assert.equal(result.ok, true)
  assert.equal(result.counts.callbacks, 3)
  assert.equal(result.counts.repeatSignIns, 1)
  assert.equal(result.counts.protectedDenied, registration.PROTECTED_COURSES.length)
  assert.equal(log.authorizeStates.length, 3)
  // Every callback used the state from its own interception: no stale reuse.
  assert.deepEqual(log.callbackStates, log.authorizeStates)
})

// The normal tests/*.test.mjs CI command must include gate contracts.
require('../ops/qa/chi9-post-deploy-gate.test.cjs')

test('exact production markers reject mock exchange and verification with flag present or absent', async () => {
  const run = 'a'.repeat(32), state = 'S'.repeat(43)
  const {verifier} = oauthProof(state, secret)
  const code = qaMockAuthCode(run, 'login', state)
  const token = qaExchangeMockCode(code, verifier, {clientSecret: secret})
  const saved = {...process.env}
  try {
    const variants = [
      {RENDER_SERVICE_ID: 'srv-dc5t55s9v7es73btkb3g'},
      {RENDER_EXTERNAL_HOSTNAME: 'gameofcreation.tech'},
      {SERVER_URL: 'https://gameofcreation.tech'},
    ].flatMap(marker => ['true', undefined].map(flag => ({...marker, QA_GOOGLE_MOCK_ENABLED: flag})))
    variants.push({QA_GOOGLE_MOCK_ENABLED: undefined}, {APP_ENV: undefined})
    for (const variant of variants) {
      for (const k of Object.keys(process.env)) delete process.env[k]
      for (const [k,v] of Object.entries({...staging, ...variant})) if (v !== undefined) process.env[k] = v
      let real = 0
      assert.equal(qaGoogleSeam(), null)
      await assert.rejects(qaExchange(code, verifier, {clientSecret: secret}, async () => {real++; return 'real'}))
      await assert.rejects(qaVerify(token, 'kod134-qa-client', async () => {real++; return {}}))
      assert.equal(real, 0, 'mock-prefixed credentials never reach the provider')
      assert.equal(await qaExchange('real-code', verifier, {clientSecret: secret}, async () => 'real'), 'real')
      assert.deepEqual(await qaVerify('real-credential', 'aud', async () => ({real: true})), {real: true})
    }
  } finally {
    for (const k of Object.keys(process.env)) delete process.env[k]
    Object.assign(process.env, saved)
  }
})

test('database host proof requires both exact known hosts and refuses equal values', () => {
  const env = {QA_VERIFIED_STAGING_DB_HOST: 'staging.invalid', QA_PRODUCTION_DB_HOST: 'production.invalid'}
  assert.equal(verifiedDatabaseHosts(env), true)
  for (const change of [{QA_PRODUCTION_DB_HOST: undefined}, {QA_VERIFIED_STAGING_DB_HOST: undefined},
    {QA_PRODUCTION_DB_HOST: 'staging.invalid'}, {QA_VERIFIED_STAGING_DB_HOST: ''}]) {
    assert.equal(verifiedDatabaseHosts({...env, ...change}), false, JSON.stringify(change))
  }
})

// In-memory staging transport for the shared HTTP lifecycle: no browser,
// network or database. It models only the fixed allowlisted routes.
function fakeStaging(options = {}) {
  const config = {role: 'learner', exactRole: null, disabled: false, denyStatus: 403, repeatNewId: false,
    nonzero: null, paginate: false, adminRole: 'admin', meEmail: null, malformedUsers: false, startId: 20, ...options}
  const users = new Map(Object.entries(config.seedUsers || {}))
  const sessions = new Map()
  let nextId = config.startId
  let seq = 0
  const requests = []
  const attempts = new Map()
  const lookups = {courses: 0}
  let returnPath = '/learn'
  const signIn = email => {
    if (!users.has(email)) users.set(email, {id: nextId++})
    else if (config.repeatNewId) users.get(email).id = nextId++
    const session = String(users.get(email).id).padStart(3, '0') + 'B'.repeat(40)
    sessions.set(session, email)
    return {id: users.get(email).id, session}
  }
  const refuseCourseLookup = async () => { lookups.courses++; throw new Error('course lookup forbidden') }
  const handlers = config.realHandlers ? buildGoogleHandlers({
    config: () => ({origin: qaStagingOrigin, clientID: 'kod134-qa-client', clientSecret: secret}),
    store: async () => ({
      async createAttempt(browser, state, next) { attempts.set(browser + ':' + state, {next, previousHash: null}) },
      async consumeAttempt(browser, state) {
        const key = browser + ':' + state
        const attempt = attempts.get(key)
        attempts.delete(key)
        return attempt || null
      },
      async signIn(identity) { return signIn(identity.email) },
      async revoke() {},
      canReadAnyCourse: refuseCourseLookup,
      canReadCourse: refuseCourseLookup,
    }),
    audit() {},
    exchange: async (code, verifier, cfg) => qaExchangeMockCode(code, verifier, cfg),
    verify: async (token, aud) => qaVerifyMockCredential(token, aud),
  }) : null
  const response = (status, value) => ({status, body: value === undefined ? '' : JSON.stringify(value), headers: {}, setCookies: []})
  const collection = (docs, limit = 2) => ({
    docs, totalDocs: docs.length, limit, totalPages: config.paginate ? 2 : 1, page: 1, pagingCounter: 1,
    hasPrevPage: false, hasNextPage: config.paginate, prevPage: null, nextPage: config.paginate ? 2 : null,
  })
  const transport = async ({url, method, headers = {}, body}) => {
    requests.push({url, method, headers, body})
    const target = new URL(url)
    const p = target.pathname
    if (handlers && (p === '/auth/google/attempt' || p === '/auth/google/callback')) {
      const handler = p.endsWith('/attempt') ? handlers.attempt : handlers.callback
      const result = await handler(new Request(url, {method, headers, body}))
      return {status: result.status, body: await result.text(), headers: result.headers, setCookies: result.headers.getSetCookie()}
    }
    if (method === 'POST' && p === '/api/users/login') return response(200, {token: 'synthetic-token', user: {role: config.adminRole, disabled: false}})
    if (method === 'POST' && p === '/auth/google/attempt') {
      returnPath = target.searchParams.get('next')
      const state = String(++seq).padStart(3, '0') + 'S'.repeat(40)
      return {status: 303, body: '', headers: {location: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({state, redirect_uri: target.origin + '/auth/google/callback'})},
        setCookies: ['__Host-tds-google-attempt=' + 'A'.repeat(43) + '; Path=/; Secure; HttpOnly']}
    }
    if (method === 'GET' && p === '/auth/google/callback') {
      const [, entry, runID] = String(target.searchParams.get('code') || '').split('.')
      const email = `kod134-qa-${entry}-${runID}@example.invalid`
      const {session} = signIn(email)
      return {status: 303, body: '', headers: {location: target.origin + returnPath},
        setCookies: ['__Host-tds-google-session=' + session + '; Path=/; Secure; HttpOnly']}
    }
    if (method === 'GET' && p === '/api/users/me') {
      const email = sessions.get((headers.Cookie || '').split('=')[1])
      if (!email) return response(401)
      return response(200, {user: {id: users.get(email).id, email: config.meEmail || email, role: config.role, disabled: config.disabled}})
    }
    if (method === 'GET' && p === '/api/users') {
      if (config.malformedUsers) return response(200, {docs: 'not-an-array', totalDocs: 1, limit: 2, page: 1})
      const email = target.searchParams.get('where[email][equals]')
      const id = Number(target.searchParams.get('where[id][equals]'))
      const rows = [...users].map(([value, row]) => ({id: row.id, email: value, role: config.exactRole || config.role, disabled: config.disabled}))
      const docs = email ? rows.filter(row => row.email === email) : rows.filter(row => row.id === id)
      return response(200, collection(docs))
    }
    if (p === '/api/enrollments' && headers.Cookie) return {status: config.denyStatus, body: '', headers: {}, setCookies: []}
    if (p.startsWith('/api/')) return response(200, collection(config.nonzero && p === '/api/' + config.nonzero ? [{id: 99}] : []))
    throw new Error('unexpected request ' + method + ' ' + url)
  }
  return {transport, users, requests, lookups}
}

function httpEnv() {
  return {
    APP_ENV: 'staging', QA_GOOGLE_MOCK_ENABLED: 'true', RENDER_SERVICE_ID: qaStagingServiceID,
    QA_GOOGLE_RUN_ID: 'f'.repeat(32), QA_VERIFIED_STAGING_DB_HOST: 'staging.invalid', QA_PRODUCTION_DB_HOST: 'production.invalid',
    TEST_USER_EMAIL: 'synthetic-admin@example.invalid', TEST_USER_PASSWORD: 'synthetic-only',
  }
}

async function runFake(options, env = {}) {
  const configured = {...httpEnv(), ...env}
  const fake = fakeStaging(options)
  const result = await httpRegistration.runRegistrationHttp({
    env: configured, origin: httpRegistration.STAGING_ORIGIN, runID: configured.QA_GOOGLE_RUN_ID, transport: fake.transport,
  })
  return {result, fake}
}

test('HTTP lifecycle provisions two identities, repeats one with the same ID and reads zero owned rows', async () => {
  const {result, fake} = await runFake()
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.deepEqual(result.counts, {users: 2, enrollments: 0, consents: 0, redemptions: 0, payments: 0, sends: 0})
  assert.deepEqual(result.repeat, {sameId: true, additionalUsers: 0})
  assert.deepEqual(result.deny, {enrollments: 403})
  assert.equal(result.identities.length, 2)
  assert.equal(new Set(result.identities.map(i => i.id)).size, 2)
  for (const identity of result.identities) {
    assert.notEqual(identity.id, 4)
    assert.match(identity.email, /^\w\w\*\*\*@example\.invalid$/)
  }
  // Every request stays on the fixed allowlist; only auth attempt and admin
  // login are POSTs, and no course/coupon/consent/payment/mail write occurs.
  for (const request of fake.requests) {
    assert.equal(new URL(request.url).origin, httpRegistration.STAGING_ORIGIN)
    assert.equal(httpRegistration.requestAllowed(request.method, new URL(request.url)), true, request.url)
  }
  assert.deepEqual([...new Set(fake.requests.filter(r => r.method === 'POST').map(r => new URL(r.url).pathname))].sort(),
    ['/api/users/login', '/auth/google/attempt'])
})

test('public registration gate uses its default HTTP transport with mocked fetch', async () => {
  const fake = fakeStaging()
  const prior = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    assert.equal(options.redirect, 'manual')
    assert.ok(options.signal instanceof AbortSignal)
    const raw = await fake.transport({url: String(url), ...options})
    const headers = new Headers(raw.headers)
    for (const cookie of raw.setCookies) headers.append('set-cookie', cookie)
    return new Response(raw.body, {status: raw.status, headers})
  }
  try {
    const result = await gate.runGoogleRegistrationCheck({env: httpEnv()})
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.counts, {users: 2, enrollments: 0, consents: 0, redemptions: 0, payments: 0, sends: 0})
    assert.deepEqual(result.repeat, {sameId: true, additionalUsers: 0})
    assert.ok(fake.requests.length > 0)
  } finally { globalThis.fetch = prior }
})

test('real Google handlers register and repeat without course lookup when registration is open or unset', async () => {
  const previous = process.env.REGISTRATION_OPEN
  try {
    for (const setting of ['true', undefined]) {
      if (setting === undefined) delete process.env.REGISTRATION_OPEN
      else process.env.REGISTRATION_OPEN = setting
      const {result, fake} = await runFake({realHandlers: true})
      assert.equal(fake.lookups.courses, 0, 'auth callback must not query any course')
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.deepEqual(result.repeat, {sameId: true, additionalUsers: 0})
      assert.equal(result.counts.users, 2)
      assert.equal(fake.requests.filter(request => new URL(request.url).pathname === '/auth/google/callback').length, 3)
      assert.equal(fake.requests.some(request => new URL(request.url).pathname.startsWith('/courses/')), false,
        'callback Location is validated without following it')
    }
  } finally {
    if (previous === undefined) delete process.env.REGISTRATION_OPEN
    else process.env.REGISTRATION_OPEN = previous
  }
})

test('HTTP lifecycle refuses missing or malformed collection pagination metadata', async () => {
  const invalid = {
    page: [undefined, null, '1', 0, 2],
    totalPages: [undefined, null, '1', 0, 2, 1.5],
    hasNextPage: [undefined, null, 'false', 0, true],
    nextPage: [undefined, false, 0, 2, '2'],
    hasPrevPage: [undefined, null, 'false', 0, true],
    prevPage: [undefined, false, 0, 1, '1'],
    pagingCounter: [undefined, null, '1', 0, 2],
  }
  for (const [field, values] of Object.entries(invalid)) {
    for (const value of values) {
      const fake = fakeStaging()
      const transport = async request => {
        const response = await fake.transport(request)
        if (new URL(request.url).pathname === '/api/users') {
          const data = JSON.parse(response.body)
          if (value === undefined) delete data[field]
          else data[field] = value
          response.body = JSON.stringify(data)
        }
        return response
      }
      const env = httpEnv()
      const result = await httpRegistration.runRegistrationHttp({env, origin: httpRegistration.STAGING_ORIGIN,
        runID: env.QA_GOOGLE_RUN_ID, transport})
      assert.equal(result.ok, false, field + ': ' + String(value))
      assert.equal(result.reason, 'response-paginated', field + ': ' + String(value))
      assert.equal(fake.requests.some(request => new URL(request.url).pathname.startsWith('/auth/google/')), false)
    }
  }
})

test('HTTP lifecycle refuses before writes on an existing identity collision', async () => {
  const runID = 'f'.repeat(32)
  const {result, fake} = await runFake({seedUsers: {[`kod134-qa-login-${runID}@example.invalid`]: {id: 30}}})
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'identity-collision')
  assert.equal(fake.requests.some(request => new URL(request.url).pathname.startsWith('/auth/google/')), false)
})

test('HTTP lifecycle refusals are fixed reasons: identity, role, duplicate, rows, pagination, deny and auth', async () => {
  for (const [options, reason] of [
    [{role: 'admin'}, 'identity-mismatch'],
    [{exactRole: 'admin'}, 'role-invalid'],
    [{disabled: true}, 'identity-mismatch'],
    [{startId: 4}, 'protected-user'],
    [{repeatNewId: true}, 'duplicate-user'],
    [{nonzero: 'enrollments'}, 'state-nonzero'],
    [{nonzero: 'course-consents'}, 'state-nonzero'],
    [{nonzero: 'coupon-redemptions'}, 'state-nonzero'],
    [{nonzero: 'payments'}, 'state-nonzero'],
    [{nonzero: 'email-sends'}, 'state-nonzero'],
    [{paginate: true}, 'response-paginated'],
    [{denyStatus: 200}, 'deny-not-403'],
    [{denyStatus: 401}, 'deny-not-403'],
    [{adminRole: 'learner'}, 'admin-auth-failed'],
    [{meEmail: 'other@example.invalid'}, 'identity-mismatch'],
    [{malformedUsers: true}, 'response-malformed'],
  ]) {
    const {result} = await runFake(options)
    assert.equal(result.ok, false, JSON.stringify(options))
    assert.equal(result.reason, reason, JSON.stringify(options))
  }
})

test('HTTP lifecycle refuses missing staging markers, host proof and credentials before transport', async () => {
  let called = 0
  const transport = async () => { called++; throw new Error('must not run') }
  for (const [change, marker] of [
    [{APP_ENV: 'production'}, 'app-env'],
    [{QA_GOOGLE_MOCK_ENABLED: 'false'}, 'mock-flag'],
    [{RENDER_SERVICE_ID: 'srv-dc5t55s9v7es73btkb3g'}, 'service-id'],
    [{QA_GOOGLE_RUN_ID: 'short'}, 'run-id'],
    [{QA_PRODUCTION_DB_HOST: 'staging.invalid'}, 'db-host-proof'],
    [{TEST_USER_PASSWORD: ''}, 'admin-credentials'],
  ]) {
    const env = {...httpEnv(), ...change}
    const result = await httpRegistration.runRegistrationHttp({env, origin: httpRegistration.STAGING_ORIGIN, runID: env.QA_GOOGLE_RUN_ID, transport})
    assert.equal(result.ok, false, marker)
    assert.equal(result.reason, 'qa-prerequisites-missing')
    assert.ok(result.missing.includes(marker), marker)
  }
  assert.equal(called, 0)
  const wrongOrigin = await httpRegistration.runRegistrationHttp({env: httpEnv(), origin: 'https://example.invalid', runID: 'f'.repeat(32), transport})
  assert.equal(wrongOrigin.reason, 'origin-not-staging')
  assert.equal(called, 0)
})

test('browser guard rejects unlisted/protected writes and bounds owned submissions', () => {
  const r = require('../ops/qa/google-registration.cjs')
  const runID = 'a'.repeat(32)
  const policy = {runID, entry: 'login', courseID: 101, budget: {attempts: 0, consents: 0, allowConsent: true}}
  const req = (url, method = 'POST', body = '') => ({url: () => r.QA_ORIGIN + url, method: () => method, postData: () => body})
  for (const p of ['/api/users/4', '/api/courses/2', '/api/payments', '/auth/test-login', '/api/email', '/admin']) {
    assert.equal(r.requestAllowed(req(p), r.QA_ORIGIN, policy), false)
    assert.equal(r.requestAllowed(req(p, 'GET'), r.QA_ORIGIN, policy), false)
  }
  assert.equal(r.requestAllowed(req('/auth/google/attempt?next=%2Flearn'), r.QA_ORIGIN, policy), true)
  assert.equal(r.requestAllowed(req('/auth/google/attempt?next=%2Flearn'), r.QA_ORIGIN, policy), false)
  const form = new URLSearchParams({email: r.syntheticEmail(runID, 'login'), firstName: 'QA', lastName: 'Learner', safety: 'on', scholarshipCode: r.couponFor(runID), phone: ''})
  assert.equal(r.requestAllowed(req('/courses/masa-banishima/consent/submit', 'POST', new URLSearchParams({...Object.fromEntries(form), scholarshipCode: 'REAL'}).toString()), r.QA_ORIGIN, policy), false)
  assert.equal(r.requestAllowed(req('/courses/masa-banishima/consent/submit', 'POST', form.toString()), r.QA_ORIGIN, policy), true)
  assert.equal(r.requestAllowed(req('/courses/masa-banishima/consent/submit', 'POST', form.toString()), r.QA_ORIGIN, policy), false)
})
