import '../ops/qa/enrollment-readiness.browser.test.cjs'
import '../ops/qa/enrollment-diagnostics.test.cjs'
import '../ops/qa/runner-session.test.cjs'
import '../ops/qa/chi9-post-deploy-gate.test.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {qaGoogleSeam, qaExchange, qaVerify, qaMockAuthCode, qaExchangeMockCode} from '../auth/google-qa.ts'
import {oauthProof} from '../auth/google-tokens.ts'
const require = createRequire(import.meta.url)
const enrollment = require('../ops/qa/enrollment-e2e.cjs')
const gate = require('../ops/qa/chi9-post-deploy-gate.cjs')
const {fixture} = require('./fixtures/enrollment-browser.cjs')
const env = {
  APP_ENV: 'staging', QA_GOOGLE_MOCK_ENABLED: 'true', RENDER_SERVICE_ID: 'srv-dc3hk5gu01pc73emb7n0',
  RENDER_EXTERNAL_HOSTNAME: new URL(enrollment.ORIGIN).hostname,
  EMAIL_TRANSPORT: 'capture', EMAIL_CAPTURE_DIR: '/fixture/private-capture', EMAIL_SENDING_ENABLED: 'false',
  QA_VERIFIED_STAGING_DB_HOST: 'staging.invalid', QA_PRODUCTION_DB_HOST: 'production.invalid',
  TEST_USER_EMAIL: 'fixture-admin@example.invalid', TEST_USER_PASSWORD: 'fixture-only', BASE_URL: enrollment.ORIGIN,
}
const gatedEnv = {...env, STAGING_GATE_ENABLED: '1', STAGING_GATE_PASSWORD: 'offline-gate-only'}
const options = {env, origin: enrollment.ORIGIN, target: 'staging'}

test('capture permits only unset or exact log provider and still refuses Brevo credentials', () => {
  for (const EMAIL_PROVIDER of [undefined, 'log']) {
    assert.deepEqual(enrollment.prerequisites({...env, EMAIL_PROVIDER}), [])
    assert.ok(enrollment.prerequisites({...env, EMAIL_PROVIDER, BREVO_API_KEY: 'fixture-only'}).includes('capture-config'))
  }
  for (const EMAIL_PROVIDER of ['brevo', 'arbitrary', '', 'LOG', 'Log', ' log', 'log ', 'log\n', ' ']) {
    assert.ok(enrollment.prerequisites({...env, EMAIL_PROVIDER}).includes('capture-config'))
  }
})

test('all required safety markers refuse before browser or transport effects', async () => {
  let calls = 0
  const transport = async () => {calls++; throw Error('forbidden')}
  const browser = {newContext() {calls++; throw Error('forbidden')}}
  for (const change of [
    {APP_ENV: 'production'}, {APP_ENV: undefined}, {QA_GOOGLE_MOCK_ENABLED: undefined},
    {RENDER_SERVICE_ID: 'srv-production'}, {RENDER_EXTERNAL_HOSTNAME: 'gameofcreation.tech'},
    {EMAIL_TRANSPORT: undefined}, {EMAIL_SENDING_ENABLED: undefined}, {EMAIL_SENDING_ENABLED: 'true'},
    {EMAIL_CAPTURE_DIR: 'relative'}, {EMAIL_PROVIDER: 'brevo'}, {BREVO_API_KEY: 'fixture-only'},
    {SERVER_URL: 'https://gameofcreation.tech'}, {NEXT_PUBLIC_SERVER_URL: 'https://lookalike.invalid'},
    {QA_PRODUCTION_DB_HOST: 'staging.invalid'}, {TEST_USER_PASSWORD: undefined}, {STAGING_GATE_ENABLED: '1'}, {STAGING_GATE_PASSWORD: ''},
  ]) {
    const result = await enrollment.runEnrollmentE2E({...options, env: {...env, ...change}, browser, transport, outDir: '/fixture'})
    assert.equal(result.ok, false, JSON.stringify(change))
  }
  const credentialOrigin = new URL(enrollment.ORIGIN)
  credentialOrigin.username = 'fake'
  for (const origin of ['https://gameofcreation.tech', enrollment.ORIGIN + '/path', 'http://127.0.0.1', credentialOrigin.href, enrollment.ORIGIN + '?x=1']) {
    assert.equal((await enrollment.runEnrollmentE2E({...options, origin, browser, transport, outDir: '/fixture'})).ok, false)
  }
  assert.equal(calls, 0)
})

test('bounded browser policy permits only the owned auth, course and progress contracts', () => {
  const policy = {runID: 'a'.repeat(32), state: 'S'.repeat(43), attempts: 0, enrollments: 0, progress: 0, owned: false, lessons: ['/learn/4/10']}
  const request = (p, method = 'GET', body = '') => ({url: () => enrollment.ORIGIN + p, method: () => method, postData: () => body})
  for (const p of ['/_staging-gate/login', '/_staging-gate/login?next=%2Flearn%2F4', '/admin/api/users', '/api/email', '/learn/1', '/learn/2', '/learn/3', '/learn/17530', '/learn/17532', '/auth/test-login', '/api/payments', '/courses/masa-banishima/consent/submit']) {
    assert.equal(enrollment.allowed(request(p), policy), false)
    assert.equal(enrollment.allowed(request(p, 'POST'), policy), false)
  }
  const attempt = '/auth/google/attempt?next=' + encodeURIComponent(enrollment.ENTRY)
  assert.equal(enrollment.allowed(request(attempt + '&next=/learn', 'POST'), policy), false)
  assert.equal(enrollment.allowed(request(attempt, 'POST'), policy), true)
  assert.equal(enrollment.allowed(request(attempt, 'POST'), policy), true)
  assert.equal(enrollment.allowed(request(attempt, 'POST'), policy), false)
  const code = qaMockAuthCode(policy.runID, 'login', policy.state)
  const callback = '/auth/google/callback?' + new URLSearchParams({state: policy.state, code})
  assert.equal(enrollment.allowed(request(callback), policy), true)
  assert.equal(enrollment.allowed(request(callback + '&state=other'), policy), false)
  assert.equal(enrollment.allowed(request(callback.replace('S', 'T')), policy), false)
  assert.equal(enrollment.allowed(request(enrollment.ENTRY + '/submit', 'POST'), policy), false)
  policy.owned = true
  assert.equal(enrollment.allowed(request(enrollment.ENTRY + '/submit', 'POST', 'user=4'), policy), false)
  assert.equal(enrollment.allowed(request(enrollment.ENTRY + '/submit', 'POST'), policy), true)
  assert.equal(enrollment.allowed(request(enrollment.ENTRY + '/submit', 'POST'), policy), false)
  for (const body of [{courseId: 2, lessonId: 10, action: 'complete'}, {courseId: 4, lessonId: 99, action: 'complete'}, {courseId: 4, lessonId: 10, action: 'undo'}, {courseId: 4, lessonId: 10, action: 'complete', user: 4}]) {
    assert.equal(enrollment.allowed(request('/api/progress-action', 'POST', JSON.stringify(body)), policy), false)
  }
  assert.equal(enrollment.allowed(request('/api/progress-action', 'POST', JSON.stringify({courseId: 4, lessonId: 10, action: 'complete'})), policy), true)
})

test('hydration locks one course4 canonical ID and never grants progress authority', () => {
  const policy = {owned: false, hydrating: false, lessons: [], progress: 0}
  const request = (p, method = 'GET', body = '') => ({url: () => enrollment.ORIGIN + p, method: () => method, postData: () => body})
  assert.equal(enrollment.allowed(request('/learn/4?lesson=10&_rsc=first'), policy), false)
  policy.hydrating = true // only the independently bound callback enables this phase
  assert.equal(enrollment.allowed(request('/learn/4?lesson=10&_rsc=first'), policy), false)
  assert.equal(enrollment.allowed(request('/api/progress-action', 'POST', JSON.stringify({courseId: 4, lessonId: 10, action: 'view'})), policy), false)
  assert.equal(enrollment.allowed(request('/learn/4?lesson=10&_rsc=first'), policy), true)
  assert.equal(enrollment.allowed(request('/learn/4?lesson=10'), policy), true)
  for (const p of ['/learn/4?lesson=11', '/learn/4/10', '/learn/2?lesson=10', '/learn/4?lesson=10&other=1', '/learn/4?lesson=10&_rsc=a&_rsc=b']) {
    assert.equal(enrollment.allowed(request(p), policy), false, p)
  }
  assert.equal(enrollment.allowed(request('/api/progress-action', 'POST', JSON.stringify({courseId: 4, lessonId: 10, action: 'complete'})), policy), false)
  policy.hydrating = false
  assert.equal(enrollment.allowed(request('/learn/4?lesson=10'), policy), false)
  policy.owned = true; policy.lessons = ['/learn/4/10']
  assert.equal(enrollment.allowed(request('/learn/4?lesson=10&_rsc=later'), policy), true)
  assert.equal(enrollment.allowed(request('/learn/4?lesson=11'), policy), false)
})

test('read transport uses the actual Payload prefix and manual redirect boundary', async () => {
  let called = 0
  const transport = enrollment.createReadTransport(async (url, opts) => {
    called++
    assert.equal(url.pathname, '/admin/api/users/login')
    assert.equal(opts.redirect, 'manual')
    assert.ok(opts.signal instanceof AbortSignal)
    return new Response('{}')
  })
  await transport({url: enrollment.ORIGIN + '/api/users/login', method: 'POST', body: '{}'})
  await assert.rejects(transport({url: enrollment.ORIGIN + '/api/payments', method: 'POST'}))
  await assert.rejects(transport({url: 'https://example.invalid/api/users/login', method: 'POST'}))
  assert.equal(called, 1)
})

test('gated read transport authenticates once, keeps JWT separate and refuses bad contracts without secrets', async () => {
  const request = {url: enrollment.ORIGIN + '/api/users/login', method: 'POST', body: '{}'}
  const fake = fixture(null, {gated: true})
  const login = await fake.transport(request)
  assert.equal(login.status, 200)
  await fake.transport(request)
  assert.deepEqual(fake.log.gate, {transportForms: 1, transportPosts: 1, browserForms: 0, browserPosts: 0, fresh: 0})
  for (const mutation of [
    {password: ''}, {password: 'wrong-private-password'}, {gateRedirect: '/learn/4'},
    {gateRedirect: 'https://outside.example.invalid/'}, {gateRedirect: enrollment.ORIGIN + '/admin/api/users/login'},
    {gateFormExternal: true}, {gateFormCookie: true}, {gateLoginCookie: true}, {fetchFailure: true},
  ]) {
    const fake = fixture(null, {gated: true, ...mutation})
    await assert.rejects(fake.transport(request), error => {
      assert.equal(error.message, 'staging-gate-refused')
      assert.equal(/offline-gate-only|signature|wrong-private-password|private-error/.test(String(error)), false)
      return true
    })
    assert.equal(fake.log.requests.length, 0)
    assert.ok(fake.log.gate.transportPosts <= 1)
    // Failed authentication is never retried, even when called again.
    const before = fake.log.gate.transportPosts
    await assert.rejects(fake.transport(request))
    assert.equal(fake.log.gate.transportPosts, before)
  }
})

test('default read transport honors injected env and never shares an admin session with the browser', async () => {
  const fake = fixture(null, {gated: true})
  const savedFetch = globalThis.fetch
  let contexts = 0
  try {
    globalThis.fetch = fake.fetchImpl
    const result = await enrollment.runEnrollmentE2E({...options, env: gatedEnv, outDir: '/fixture', browser: {
      newContext(options) {
        contexts++
        assert.equal(options.storageState, undefined)
        assert.equal(options.extraHTTPHeaders, undefined)
        throw Error('offline-gate-only private-error')
      },
    }})
    assert.deepEqual(result, {ok: false, step: 'setup', reason: 'enrollment-browser-failed'})
    assert.equal(contexts, 1)
    assert.equal(fake.log.gate.transportPosts, 1)
  } finally {globalThis.fetch = savedFetch}
})

test('axe source resolves from the QA module and enforces exact version lazily', () => {
  const vm = require('node:vm')
  const source = fs.readFileSync(new URL('../ops/qa/chi9-admin-accessibility.cjs', import.meta.url), 'utf8')
  for (const version of [null, '4.14.0', '4.14.2', '4.14.1']) {
    let resolutions = 0
    const localRequire = name => name === 'axe-core/package.json' ? {version} : require(name.startsWith('./') ? '../ops/qa/' + name.slice(2) : name)
    localRequire.resolve = name => {
      resolutions++
      assert.equal(name, 'axe-core/axe.min.js')
      if (version === null) throw Error('missing')
      return '/fixture/qa/node_modules/axe-core/axe.min.js'
    }
    const auditModule = {exports: {}}
    vm.runInNewContext('(function(require,module,__filename){' + source + '\n})(require,module,__filename)', {require: localRequire, module: auditModule, __filename: '/fixture/qa/chi9-admin-accessibility.cjs', process, console})
    assert.equal(resolutions, 0, 'unrelated imports need no axe installation')
    if (version === '4.14.1') assert.equal(auditModule.exports.resolveAxeSource(), '/fixture/qa/node_modules/axe-core/axe.min.js')
    else assert.throws(() => auditModule.exports.resolveAxeSource(), version === null ? /axe-core-missing.*4\.14\.1/ : /axe-core-version-mismatch/)
  }
})

test('mandatory gate fails missing, thrown, false and malformed proof with nonzero aggregation', async () => {
  let called = 0
  for (const result of [null, {}, {ok: false}, {ok: true}, {ok: true, counts: {enrollments: 2, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}}]) {
    const check = await gate.runEnrollmentCheck({env, lifecycle: async () => {called++; return result}})
    const report = {checks: []}
    assert.equal(check.ok, false)
    assert.equal(gate.recordEnrollmentCheck(report, check), gate.EXIT_REGRESSION)
    assert.equal(report.checks[0].status, undefined)
    assert.equal(report.checks[0].ok, false)
  }
  assert.equal((await gate.runEnrollmentCheck({env, lifecycle: async () => {throw Error('private data')}})).ok, false)
  const before = called
  assert.equal((await gate.runEnrollmentCheck({env: {...env, EMAIL_SENDING_ENABLED: 'true'}, lifecycle: async () => {called++}})).ok, false)
  assert.equal(called, before)
})

test('production mock seam stays off without changing application behavior', async () => {
  const secret = 'fixture-only-secret'
  const code = qaMockAuthCode('a'.repeat(32), 'login', 'S'.repeat(43))
  const {verifier} = oauthProof('S'.repeat(43), secret)
  const token = qaExchangeMockCode(code, verifier, {clientSecret: secret})
  const original = {...process.env}
  try {
    for (const marker of [{APP_ENV: 'production'}, {RENDER_SERVICE_ID: 'srv-dc5t55s9v7es73btkb3g'}, {RENDER_EXTERNAL_HOSTNAME: 'gameofcreation.tech'}, {SERVER_URL: 'https://app.gameofcreation.tech'}]) {
      for (const flag of ['true', undefined]) {
        const configured = {...env, PAYLOAD_SECRET: secret, ...marker, QA_GOOGLE_MOCK_ENABLED: flag}
        assert.equal(qaGoogleSeam(configured), null)
        for (const key of Object.keys(process.env)) delete process.env[key]
        for (const [key, value] of Object.entries(configured)) if (value !== undefined) process.env[key] = value
        let provider = 0
        await assert.rejects(qaExchange(code, verifier, {clientSecret: secret}, async () => {provider++}))
        await assert.rejects(qaVerify(token, 'kod134-qa-client', async () => {provider++}))
        assert.equal(provider, 0)
      }
    }
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key]
    Object.assign(process.env, original)
  }
})

test('real Chromium runs the shared gate journey entirely on intercepted offline fixtures', {timeout: 180000, skip: process.env.ENROLLMENT_BROWSER_FIXTURES !== 'true' ? 'Full Chromium fixtures run explicitly in the CI browser job' : false}, async t => {
  const {chromium} = require('playwright')
  const browser = await chromium.launch({...require('../ops/qa/browser-launch.cjs').chromiumLaunchOptions(), args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9']})
  const output = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 't98-offline-'))
  let firstIdentity
  try {
    await t.test('outer gate authenticates isolated admin transport and a fresh learner context', async () => {
      const fake = fixture(browser, {gated: true, video: true, targets: true, prefetchFirst: true})
      const result = await enrollment.runEnrollmentE2E({...options, env: gatedEnv, browser: fake.browser, transport: fake.transport, outDir: path.join(output, 'gated')})
      assert.deepEqual(result, {ok: true, reason: null, counts: {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}})
      assert.deepEqual(fake.log.gate, {transportForms: 1, transportPosts: 1, browserForms: 1, browserPosts: 1, fresh: 1})
      assert.equal(fake.log.identities.length, 2)
      assert.deepEqual(fake.log.escapedTargets, [])
      assert.equal(JSON.stringify(result).includes(gatedEnv.STAGING_GATE_PASSWORD), false)
    })
    for (const [name, cookie] of Object.entries({learner: '__Host-tds-google-session', payload: 'payload-token'})) {
      await t.test('browser outer gate refuses existing ' + name + ' session before gate requests', async () => {
        const fake = fixture(browser, {gated: true})
        const outDir = path.join(output, 'dirty-' + name)
        const dirtyBrowser = {async newContext(options) {
          // Seed after fixture setup so only the runner can reject this session.
          const context = await fake.browser.newContext(options)
          assert.equal(fake.log.gate.fresh, 1)
          await context.addCookies([{name: cookie, value: 'existing-fixture-session', url: enrollment.ORIGIN, secure: true, httpOnly: true}])
          assert.equal((await context.cookies()).some(item => item.name === cookie), true)
          return context
        }}
        const result = await enrollment.runEnrollmentE2E({...options, env: gatedEnv,
          browser: dirtyBrowser, transport: fake.transport, outDir})
        assert.deepEqual(result, {ok: false, step: 'setup', reason: 'session-not-fresh'})
        assert.deepEqual(fake.log.gate, {transportForms: 1, transportPosts: 1, browserForms: 0, browserPosts: 0, fresh: 1})
        assert.deepEqual(fake.log.identities, [])
        assert.equal(fake.repeats, 0)
        assert.equal(fake.log.screenshots, 0)
        assert.equal(fs.existsSync(outDir), false)
        assert.deepEqual(fake.log.requests, [{method: 'POST', path: '/api/users/login'}, {method: 'GET', path: '/api/users'}])
      })
    }
    for (const [name, mutation] of Object.entries({
      wrongPassword: {browserPassword: 'wrong-private-password'},
      externalForm: {browserGate: {gateFormExternal: true}},
      formCookie: {browserGate: {gateFormCookie: true}},
      externalRedirect: {browserGate: {gateRedirect: 'https://outside.example.invalid/' }},
      unrelatedRedirect: {browserGate: {gateRedirect: '/learn/4'}},
      unrelatedCookie: {browserGate: {gateLoginCookie: true}},
    })) {
      await t.test('browser outer gate refuses ' + name + ' with secret-free output', async () => {
        const fake = fixture(browser, {gated: true, ...mutation})
        const result = await enrollment.runEnrollmentE2E({...options,
          env: {...gatedEnv, ...(mutation.browserPassword ? {STAGING_GATE_PASSWORD: mutation.browserPassword} : {})},
          browser: fake.browser, transport: fake.transport, outDir: path.join(output, 'gate-' + name)})
        assert.equal(result.ok, false)
        assert.ok(['staging-gate-refused', 'enrollment-browser-failed', 'browser-timeout'].includes(result.reason))
        assert.equal(/offline-gate-only|signature|wrong-private-password|outside/.test(JSON.stringify(result)), false)
        assert.equal(fake.log.identities.length, 0)
        assert.ok(fake.log.gate.browserPosts <= 1)
        assert.equal(fake.log.requests.some(r => r.path === '/learn/4'), false)
        assert.deepEqual(fake.log.escapedTargets, [])
      })
    }
    await t.test('happy path captures 16 PNGs and repeats exact one enrollment with a fresh identity', async () => {
      const fake = fixture(browser, {video: true, prefetchFirst: true, prefetchValue: '3', hydrationDelay: 800})
      let proof
      const result = await gate.runEnrollmentCheck({env, browser: fake.browser, transport: fake.transport, outDir: path.join(output, 'happy'), lifecycle: async opts => {proof = await enrollment.runEnrollmentE2E(opts); return proof}})
      assert.equal(result.ok, true, JSON.stringify(proof))
      assert.ok(fake.log.hydrations >= 1, 'actual initial router-like RSC fetch completed')
      assert.ok(fake.log.deniedCDP.includes(enrollment.ORIGIN + '/learn/4?lesson=11&_rsc=next'), 'speculative next video denied before active hydration')
      assert.equal(fake.log.errors.filter(x => x === 'login_ok').length, 2, 'real handler callback ran twice')
      assert.equal(fake.repeats, 1)
      assert.equal(fake.log.identities.length, 2)
      firstIdentity = fake.log.identities[0]
      assert.equal(fake.log.identities[0], fake.log.identities[1])
      assert.match(fake.log.identities[0], /^kod134-qa-login-[a-f0-9]{32}@example\.invalid$/)
      assert.equal(fake.log.screenshots, 16)
      const files = fs.readdirSync(path.join(output, 'happy'))
      assert.equal(files.length, 16)
      for (const file of files) assert.equal(fs.readFileSync(path.join(output, 'happy', file)).subarray(1, 4).toString(), 'PNG')
      assert.equal(gate.recordEnrollmentCheck({checks: []}, result), 0)
    })
    await t.test('context denies popup initial GETs, subframes and worker before transport', async () => {
      const fake = fixture(browser, {video: true, targets: true})
      const result = await enrollment.runEnrollmentE2E({...options, browser: fake.browser, transport: fake.transport, outDir: path.join(output, 'targets')})
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.ok(fake.log.deniedTargets.includes('https://outside.example.invalid/popup'))
      assert.ok(fake.log.deniedTargets.includes(enrollment.ORIGIN + '/admin/api/users'))
      assert.ok([...fake.log.deniedTargets, ...fake.log.deniedCDP].includes('https://outside.example.invalid/frame'))
      assert.ok(fake.log.errors.includes('qa-worker-denied'))
      assert.equal(fake.log.requests.some(r => r.path === '/assets/worker.js'), false)
      assert.ok(fake.log.closedSockets > 0)
      assert.deepEqual(fake.log.escapedTargets, [])
      assert.equal(fake.log.requests.some(r => r.path === '/admin/api/users'), false)
    })
    await t.test('document course and a second run use a different fresh identity', async () => {
      const fake = fixture(browser)
      const result = await enrollment.runEnrollmentE2E({...options, browser: fake.browser, transport: fake.transport, outDir: path.join(output, 'document')})
      assert.equal(result.ok, true, JSON.stringify(result))
      assert.equal(fake.log.identities[0], fake.log.identities[1])
      assert.notEqual(fake.log.identities[0], firstIdentity)
    })
    for (const [name, mutation] of Object.entries({
      collision: {collision: true}, wrongUser: {row: {user: 4}}, wrongCourse: {row: {course: 2}}, revoked: {row: {revokedAt: '2026-01-01'}},
      duplicate: {extraRow: true}, repeatDuplicate: {duplicateRepeat: true}, pagination: {pagination: {hasNextPage: true}},
      protectedUser: {user: {id: 4}}, wrongMe: {video: true, me: {email: 'other@example.invalid'}},
      emailSend: {emailSend: true}, redirect: {redirectStatus: 307}, progress: {progressFailure: true},
      missingPlayer: {video: true, missingPlayer: true},
      persistence: {noPersistence: true}, screenshot: {screenshotFailure: true},
    })) {
      await t.test(name + ' fails the actual shared journey', async () => {
        const fake = fixture(browser, mutation)
        const result = await enrollment.runEnrollmentE2E({...options, browser: fake.browser, transport: fake.transport, outDir: path.join(output, name)})
        assert.equal(result.ok, false, name)
        const reason = {collision: 'collection-count-or-pagination', wrongUser: 'enrollment-row', wrongCourse: 'enrollment-row', revoked: 'enrollment-row', duplicate: 'collection-count-or-pagination', repeatDuplicate: 'collection-count-or-pagination', pagination: 'collection-count-or-pagination', protectedUser: 'identity-mismatch', wrongMe: 'session-identity', emailSend: 'collection-count-or-pagination', redirect: 'legacy-not-308', progress: 'progress-save', missingPlayer: 'video-player-missing', persistence: 'completion-persistence-timeout', screenshot: 'enrollment-browser-failed'}
        assert.equal(result.reason, reason[name], name)
        const step = {collision: 'setup', wrongUser: 'enrollment-row', wrongCourse: 'enrollment-row', revoked: 'enrollment-row',
          duplicate: 'enrollment-row', repeatDuplicate: 'repeat-enrollment', pagination: 'setup',
          protectedUser: 'identity-binding', wrongMe: 'identity-binding', emailSend: 'side-effect-audit',
          redirect: 'legacy-redirects', progress: 'first-lesson', missingPlayer: 'first-lesson', persistence: 'first-lesson', screenshot: 'enroll-capture'}
        assert.equal(result.step, step[name], name)
        assert.equal(gate.recordEnrollmentCheck({checks: []}, result), gate.EXIT_REGRESSION)
        if (name === 'collision' || name === 'pagination') assert.equal(fake.log.identities.length, 0)
      })
    }
  } finally {await browser.close()}
})


test('enrollment gate sanitizes success counts and prerequisite diagnostics without lifecycle effects', async () => {
  const counts = {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots: 16}
  const success = await gate.runEnrollmentCheck({env, lifecycle: async () => ({ok: true,
    counts: {...counts, email: 'private@example.invalid'}, token: 'fixture-private'})})
  assert.deepEqual(success, {ok: true, counts})
  const refused = await gate.runEnrollmentCheck({env: {...env, EMAIL_SENDING_ENABLED: 'true'},
    lifecycle: async () => {assert.fail('prerequisite refusal must precede lifecycle')}})
  assert.deepEqual(refused, {ok: false, reason: 'enrollment-prerequisites-missing',
    diagnostic: {step: 'prerequisites', reason: 'enrollment-prerequisites-missing'}})
})
