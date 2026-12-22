'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { STAGING_ORIGIN: origin, validateTarget, TARGET_ERROR } = require('./guard.cjs')
const { requestDecision, handleRoute, LOGIN_PATHS } = require('./request-policy.cjs')
const { authenticate, logout, learnerCourseJourney, adminJourney } = require('./journeys.cjs')
const host = new URL(origin).hostname
const invalidTargets = [undefined, null, 42, '', 'invalid', 'https://', origin + '?', origin + '#', origin + '/x', origin + '/..', origin + ':443', origin + ':444', origin.toUpperCase(), ' ' + origin, origin + '\n', origin + '\\', `https://user:pass@${host}`, `https://@${host}`, `https://${host}.`, `https://%63${host.slice(1)}`, `https://${host}.evil.invalid`, `https://evil.invalid@${host}`, `https://sub.${host}`, '//example.com', '/relative', 'ftp://example.com', 'file:///tmp/x', 'data:text/plain,x', 'javascript:void(0)', 'ws://example.com', 'wss://example.com', 'http://localhost:9000', 'http://127.0.0.1:9000', 'http://127.1', 'http://2130706433', 'http://[::1]:9000', origin.replace('https:', 'http:'), ...['gameofcreation.tech', 'www.gameofcreation.tech', 'learn.gameofcreation.tech', 'nested.staging.gameofcreation.tech', 'example.com'].flatMap(h => ['http:', 'https:'].map(p => `${p}//${h}`))]
test('canonical staging target only, with no loopback option bypass', () => {
  assert.equal(validateTarget(origin), origin)
  assert.equal(validateTarget(origin + '/'), origin)
  for (const value of invalidTargets) {
    assert.throws(() => validateTarget(value), { message: TARGET_ERROR })
    assert.throws(() => validateTarget(value, { allowLoopback: true }), { message: TARGET_ERROR })
  }
})
test('real CLI refuses before runner, Playwright, browser and networking using in-memory tripwires', () => {
  const preload = `
    const Module = require('node:module'); const load = Module._load;
    Module._load = function(id, ...args) {
      if (/playwright|browser-launch|journeys|request-policy|https?$|http2$|net$|tls$|undici|child_process/.test(id)) { process.stderr.write('TRIPWIRE\\n'); process.exit(91) }
      return load.call(this, id, ...args)
    };
    global.fetch = () => { process.stderr.write('TRIPWIRE\\n'); process.exit(92) };
    process.argv = [process.execPath, ${JSON.stringify(require.resolve('./run.cjs'))}];
    require(${JSON.stringify(require.resolve('./run.cjs'))});`
  for (const target of invalidTargets.filter(value => typeof value === 'string')) {
    const result = spawnSync(process.execPath, ['-e', preload], { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH, STAGING_SYSTEM_BASE_URL: target, ALLOW_LOCALHOST: '1', ALLOW_LOOPBACK: '1' } })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.equal(result.stderr, TARGET_ERROR + '\n')
  }
})
const decide = overrides => requestDecision({ origin, url: origin + '/', method: 'GET', ...overrides })
test('only three exact scoped Staging auth endpoints permit POST', () => {
  for (const [loginScope, path] of Object.entries(LOGIN_PATHS)) {
    assert.equal(decide({ url: origin + path, method: 'POST', loginScope }), loginScope === 'gate' ? 'gate' : 'auth')
    for (const suffix of ['?x', '/', '#x']) assert.equal(decide({ url: origin + path + suffix, method: 'POST', loginScope }), 'block')
    assert.equal(decide({ url: origin + path, method: 'POST' }), 'block')
    assert.equal(decide({ url: origin + path, method: 'POST', loginScope, redirected: true }), 'block')
  }
  for (const path of ['/', '/api/courses', '/api/lessons', '/api/enrollments', '/api/course-waitlist-entries', '/api/media', '/api/course-emails', '/api/progress-action', '/api/progress-position', '/api/lesson-duration', '/courses/masa-banishima/waitlist/submit']) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(decide({ url: origin + path, method, body: { courseId: 4, lessonId: 99, action: 'view' } }), 'block')
  }
})
test('safe reads are narrow; credentials, protected records, mutation GETs and spoofing denied', () => {
  for (const path of ['/', '/courses', '/water', '/systems', '/courses/masa-banishima', '/courses/masa-banishima/waitlist?cohort=pilot', '/learn/4?lesson=99', '/admin', '/admin/collections/courses', '/admin/collections/lessons', '/_next/static/chunks/app.js']) {
    for (const method of ['GET', 'HEAD']) assert.equal(decide({ url: origin + path, method }), 'read')
  }
  for (const path of ['/api/users/logout', '/admin/api/users/logout', '/auth/google/callback', '/auth/google/logout', '/api/users/login', '/admin/api/users/login', '/api/users/4', '/admin/collections/users/4', '/admin/collections/courses/4', '/courses/masa-banishima/waitlist?sent=1', '/_next/static/../api/logout', '/learn/%34', '/learn/4?lesson=2&x=1', ...[1, 2, 3, 17530, 17532].flatMap(id => [`/learn/${id}`, `/api/courses/${id}`, `/admin/collections/courses/${id}`])]) assert.equal(decide({ url: origin + path }), 'block')
  for (const url of ['https://evil.invalid/', `https://user:pass@${host}/`, `https://@${host}/`, `https://${host}:443/`, origin + '\\api/users/logout', origin + '/%2e%2e/api/users/logout']) assert.equal(decide({ url }), 'block')
})
test('auth scopes always reset after failed identity or logout checks', async () => {
  const state = { loginScope: null }
  const page = { evaluate: async () => false }
  await assert.rejects(authenticate(page, {}, state, 'learner'))
  assert.equal(state.loginScope, null)
  await assert.rejects(logout(page, {}, state))
  assert.equal(state.loginScope, null)
})
function fakeRoute(url, method, status, location, headers = {}) {
  const calls = []
  const route = { calls, request: () => ({ url: () => url, method: () => method, redirectedFrom: () => null }), fetch: async options => { calls.push(['fetch', options]); return { status: () => status, headers: () => ({ location, ...headers }) } }, fulfill: async options => { calls.push(['fulfill']); route.fulfilled = options }, abort: async () => { calls.push(['abort']) } }
  return route
}
test('transport never auto-follows redirects; external/credential/dangerous read hops abort', async () => {
  for (const location of ['https://evil.invalid/', `https://user:pass@${host}/`, '/api/users/logout', '/learn/1', '/admin/collections/courses/4', '/x/../', '//evil.invalid/', `https://@${host}/`, '/%2e%2e/']) {
    const route = fakeRoute(origin + '/', 'GET', 302, location)
    let denied = 0
    await handleRoute(route, { origin }, () => denied++)
    assert.equal(denied, 1)
    assert.deepEqual(route.calls, [['fetch', { maxRedirects: 0, timeout: 30000 }], ['abort']])
  }
  const gate = fakeRoute(origin + LOGIN_PATHS.gate, 'POST', 303, '/')
  await handleRoute(gate, { origin, loginScope: 'gate' }, () => assert.fail())
  assert.deepEqual(gate.calls, [['fetch', { maxRedirects: 0, timeout: 30000 }], ['fulfill']])
  const next = fakeRoute(origin + '/', 'GET', 302, 'https://evil.invalid/')
  await handleRoute(next, { origin }, () => {})
  assert.equal(next.calls.at(-1)[0], 'abort')
  for (const path of [LOGIN_PATHS.learner, LOGIN_PATHS.admin]) {
    const allowed = fakeRoute(origin + path, 'POST', 200)
    await handleRoute(allowed, { origin, loginScope: path === LOGIN_PATHS.admin ? 'admin' : 'learner' }, () => {})
    assert.deepEqual(allowed.calls, [['fetch', { maxRedirects: 0, timeout: 30000 }], ['fulfill']])
  }
})

test('missing password exits nonzero before Playwright or networking', () => {
  const preload = `
    const Module = require('node:module'); const load = Module._load;
    Module._load = function(id, ...args) {
      if (/playwright|browser-launch|https?$|net$|tls$|undici/.test(id)) process.exit(91);
      return load.call(this, id, ...args);
    };
    process.argv = [process.execPath, ${JSON.stringify(require.resolve('./run.cjs'))}];
    require(${JSON.stringify(require.resolve('./run.cjs'))});`;
  const result = spawnSync(process.execPath, ['-e', preload], { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH } })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, 'Staging journeys BLOCKED: WEB_APPS_PASSWORD missing.\n')
})


test('safe first-hop redirects cannot expose an unchecked second hop to the browser', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    for (const location of ['/', '/courses', origin + '/systems']) {
      const route = fakeRoute(origin + '/water', 'GET', status, location)
      let denied = 0
      await handleRoute(route, { origin }, () => denied++)
      assert.equal(denied, 1)
      assert.equal(route.fulfilled, undefined)
      assert.deepEqual(route.calls, [['fetch', { maxRedirects: 0, timeout: 30000 }], ['abort']])
    }
  }
})
test('only successful gate redirect to root becomes a local cookie-preserving 200', async () => {
  for (const location of ['/', origin + '/']) {
    const cookie = 'unit-gate=fixture; Secure; HttpOnly'
    const route = fakeRoute(origin + LOGIN_PATHS.gate, 'POST', 303, location, { 'set-cookie': cookie, 'content-length': '0', 'content-encoding': 'gzip' })
    await handleRoute(route, { origin, loginScope: 'gate' }, () => assert.fail('Gate denied'))
    assert.equal(route.fulfilled.status, 200)
    assert.equal(route.fulfilled.body, '')
    assert.equal(route.fulfilled.headers['set-cookie'], cookie)
    for (const name of ['location', 'content-length', 'content-encoding']) assert.equal(route.fulfilled.headers[name], undefined)
    assert.equal(route.calls.filter(([name]) => name === 'fetch').length, 1)
  }
  for (const [status, location] of [[302, '/'], [307, '/'], [200, '/'], [401, '/'], [500, '/'], [303, '/courses'], [303, '/?next=x'], [303, 'https://gameofcreation.tech/']]) {
    const route = fakeRoute(origin + LOGIN_PATHS.gate, 'POST', status, location)
    let denied = 0
    await handleRoute(route, { origin, loginScope: 'gate' }, () => denied++)
    assert.equal(denied, 1)
    assert.equal(route.fulfilled, undefined)
    assert.equal(route.calls.at(-1)[0], 'abort')
  }
})
test('public prefetch keys cannot select unknown routes or proxy production resources', () => {
  for (const path of ['/courses?_rsc=abc12', '/articles?_rsc=cache-key', '/login?next=%2Flearn&_rsc=abc', '/_next/static/media/asset.webp']) assert.equal(decide({ url: origin + path }), 'read')
  for (const path of ['/courses?_rsc=a&_rsc=b', '/courses?_rsc=', '/courses?_rsc=%2Fapi%2Fusers%2Flogout', '/courses?_rsc=abc&next=x', '/auth/google/callback?_rsc=abc', '/login?next=https%3A%2F%2Fgameofcreation.tech', '/_next/image?url=https%3A%2F%2Fgameofcreation.tech%2Fasset.png', '/_next/image?url=%2Fimages%2Fasset.png']) assert.equal(decide({ url: origin + path }), 'block')
})
test('transport failures abort without forwarding or exposing the exception', async () => {
  const route = fakeRoute(origin + '/courses', 'GET', 200)
  route.fetch = async () => { throw new Error('in-memory transport failure') }
  let denied = 0
  await handleRoute(route, { origin }, () => denied++)
  assert.equal(denied, 1)
  assert.equal(route.fulfilled, undefined)
  assert.deepEqual(route.calls, [['abort']])
})

test('Playwright diagnostic flags are cleared before its loader can inspect credentials', () => {
  const preload = `
    const Module = require('node:module'); const load = Module._load;
    Module._load = function(id, ...args) {
      if (id === 'playwright') process.exit(process.env.DEBUG === undefined && process.env.PWDEBUG === undefined ? 90 : 91);
      return load.call(this, id, ...args);
    };
    process.argv = [process.execPath, ${JSON.stringify(require.resolve('./run.cjs'))}];
    require(${JSON.stringify(require.resolve('./run.cjs'))});`;
  const result = spawnSync(process.execPath, ['-e', preload], { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH, WEB_APPS_PASSWORD: 'unit-fixture-value', STAGING_LEARNER_EMAIL: 'learner@example.invalid', STAGING_ADMIN_EMAIL: 'admin@example.invalid', DEBUG: 'pw:*', PWDEBUG: '1' } })
  assert.equal(result.status, 90)
  assert.equal(result.stderr, '')
  assert.ok(!result.stdout.includes('unit-fixture-value'))
})

test('all auth methods, scopes and hosts fail closed outside the exact exception', () => {
  for (const host of ['https://gameofcreation.tech', 'https://other.onrender.com', 'https://example.invalid']) {
    for (const [loginScope, path] of Object.entries(LOGIN_PATHS)) {
      assert.equal(decide({ origin: host, url: host + path, method: 'POST', loginScope }), 'block')
      assert.equal(decide({ url: host + path, method: 'POST', loginScope }), 'block')
    }
  }
  for (const [loginScope, path] of Object.entries(LOGIN_PATHS)) {
    for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'post']) {
      assert.equal(decide({ url: origin + path, method, loginScope }), 'block')
    }
    for (const otherScope of [null, 'gate', 'learner', 'admin', 'logout', 'unknown']) {
      if (LOGIN_PATHS[otherScope] === path) continue
      assert.equal(decide({ url: origin + path, method: 'POST', loginScope: otherScope }), 'block')
    }
    for (const suffix of ['?next=/', '/extra', '%2f', '?', '#']) {
      assert.equal(decide({ url: origin + path + suffix, method: 'POST', loginScope }), 'block')
    }
  }
  for (const scope of [null, 'gate', 'learner', 'admin', 'logout']) {
    for (const path of ['/api/courses', '/api/lessons/4', '/api/users/4', '/api/enrollments', '/api/course-waitlist-entries', '/api/media', '/api/course-emails', '/courses/masa-banishima/waitlist/submit']) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(decide({ url: origin + path, method, loginScope: scope }), 'block')
    }
  }
})
test('auth redirects never forward cookies or a second-hop POST', async () => {
  for (const loginScope of ['learner', 'admin', 'logout']) {
    for (const status of [301, 302, 303, 307, 308]) {
      const route = fakeRoute(origin + LOGIN_PATHS[loginScope], 'POST', status, origin + '/', { 'set-cookie': 'fixture=value' })
      let denied = 0
      await handleRoute(route, { origin, loginScope }, () => denied++)
      assert.equal(denied, 1)
      assert.equal(route.fulfilled, undefined)
      assert.deepEqual(route.calls, [['fetch', { maxRedirects: 0, timeout: 30000 }], ['abort']])
    }
  }
})
test('auth success preserves real cookies without rewriting the response', async () => {
  for (const loginScope of ['learner', 'admin', 'logout']) {
    const route = fakeRoute(origin + LOGIN_PATHS[loginScope], 'POST', 200, undefined, { 'set-cookie': 'fixture=value; Secure; HttpOnly' })
    await handleRoute(route, { origin, loginScope }, () => assert.fail())
    assert.equal(route.fulfilled.response.headers()['set-cookie'], 'fixture=value; Secure; HttpOnly')
    assert.equal(route.fulfilled.status, undefined)
  }
})
test('learner and Admin dispatch both viewports and clean up authentication after view failures', async () => {
  for (const journey of [learnerCourseJourney, adminJourney]) {
    const widths = []
    let logouts = 0
    const config = { origin, learnerEmail: 'learner@example.invalid', adminEmail: 'admin@example.invalid', secret: 'unit-fixture' }
    const isolated = async (_browser, _config, width, work) => {
      widths.push(width)
      const state = { loginScope: null }
      let signedIn = false
      const page = {
        evaluate: async (_fn, args) => {
          if (typeof args === 'string') { assert.equal(state.loginScope, 'logout'); logouts++; signedIn = false; return 200 }
          assert.ok(['learner', 'admin'].includes(state.loginScope)); signedIn = true; return true
        },
        context: () => ({ cookies: async () => signedIn ? [{ name: 'payload-token', value: 'fixture' }] : [] }),
        goto: async () => { throw new Error('in-memory view failure') },
      }
      await assert.rejects(work(page, state), /in-memory view failure/)
      assert.equal(state.loginScope, null)
    }
    await journey({}, config, isolated)
    assert.deepEqual(widths, [1280, 390])
    assert.equal(logouts, 2)
  }
})

test('masked default identities fail before Playwright or networking', () => {
  const preload = `
    const Module = require('node:module'); const load = Module._load;
    Module._load = function(id, ...args) {
      if (/playwright|browser-launch|https?$|net$|tls$|undici/.test(id)) process.exit(91);
      return load.call(this, id, ...args);
    };
    process.argv = [process.execPath, ${JSON.stringify(require.resolve('./run.cjs'))}];
    require(${JSON.stringify(require.resolve('./run.cjs'))});`;
  const result = spawnSync(process.execPath, ['-e', preload], { encoding: 'utf8', timeout: 5000,
    env: { PATH: process.env.PATH, WEB_APPS_PASSWORD: 'unit-fixture-value' } })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr, 'Staging journeys BLOCKED: set unmasked STAGING_LEARNER_EMAIL and STAGING_ADMIN_EMAIL.\n')
})
