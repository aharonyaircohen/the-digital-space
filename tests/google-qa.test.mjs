import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {ensureWelcomeCapture, verifiedDatabaseURL} from '../ops/qa/google-registration-fixture.ts'
import {oauthProof} from '../auth/google-tokens.ts'
import {googleConfig} from '../auth/google-config.ts'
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

test('database inventory requires both exact known hosts before connection', () => {
  const env = {DATABASE_URL: 'postgres://fixture:fixture@staging.invalid/fixture', QA_VERIFIED_STAGING_DB_HOST: 'staging.invalid', QA_PRODUCTION_DB_HOST: 'production.invalid'}
  assert.equal(verifiedDatabaseURL(env).stagingMatch, true)
  for (const change of [{QA_PRODUCTION_DB_HOST: undefined}, {QA_VERIFIED_STAGING_DB_HOST: undefined},
    {QA_PRODUCTION_DB_HOST: 'staging.invalid'}, {QA_VERIFIED_STAGING_DB_HOST: 'other.invalid'}]) {
    assert.throws(() => verifiedDatabaseURL({...env, ...change}))
  }
})

test('welcome evidence reads recipient/content and reuses a single capture', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kod134-capture-readback-'))
  const expected = {email: ['qa', 'example.invalid'].join('@'), key: 'synthetic-key', subject: 'welcome', html: '<p>welcome</p>', text: 'welcome'}
  let calls = 0
  const file = path.join(dir, 'capture.json')
  const record = {idempotencyKey: expected.key, templateKey: 'welcome', to: {email: expected.email}, subject: expected.subject, html: expected.html, text: expected.text}
  const send = async () => {calls++; fs.writeFileSync(file, JSON.stringify(record))}
  await ensureWelcomeCapture(dir, expected, send)
  await ensureWelcomeCapture(dir, expected, send)
  assert.equal(calls, 1)
  fs.writeFileSync(file, JSON.stringify({...record, to: {email: ['other', 'example.invalid'].join('@')}}))
  await assert.rejects(ensureWelcomeCapture(dir, expected, send), /content mismatch/)
  assert.equal(calls, 1)
  fs.writeFileSync(file, JSON.stringify(record))
  fs.writeFileSync(path.join(dir, 'duplicate.json'), JSON.stringify(record))
  await assert.rejects(ensureWelcomeCapture(dir, expected, send), /content mismatch/)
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
