'use strict'
const { test, mock } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { STAGING_ORIGIN: origin, validateTarget, TARGET_ERROR } = require('./guard.cjs')
const { requestDecision, handleRoute, LOGIN_PATHS } = require('./request-policy.cjs')
const { authenticate, logout, learnerCourseJourney, adminJourney } = require('./journeys.cjs')
const { recordDenial, recordConsole } = require('./observations.cjs')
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
  const route = { calls, request: () => ({ url: () => url, method: () => method, redirectedFrom: () => null, allHeaders: async () => ({}) }), fetch: async options => { calls.push(['fetch', options]); return { status: () => status, headers: () => ({ location, ...headers }) } }, fulfill: async options => { calls.push(['fulfill']); route.fulfilled = options }, abort: async () => { calls.push(['abort']) } }
  return route
}
test('transport never auto-follows redirects; external/credential/dangerous read hops abort', async () => {
  for (const location of ['https://evil.invalid/', `https://user:pass@${host}/`, '/api/users/logout', '/learn/1', '/admin/collections/courses/4', '/x/../', '//evil.invalid/', `https://@${host}/`, '/%2e%2e/']) {
    const route = fakeRoute(origin + '/', 'GET', 302, location)
    let denied = 0
    await handleRoute(route, { origin }, () => denied++)
    assert.equal(denied, 1)
    assert.deepEqual(route.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['abort']])
  }
  const gate = fakeRoute(origin + LOGIN_PATHS.gate, 'POST', 303, '/')
  await handleRoute(gate, { origin, loginScope: 'gate' }, () => assert.fail())
  assert.deepEqual(gate.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['fulfill']])
  const next = fakeRoute(origin + '/', 'GET', 302, 'https://evil.invalid/')
  await handleRoute(next, { origin }, () => {})
  assert.equal(next.calls.at(-1)[0], 'abort')
  for (const path of [LOGIN_PATHS.learner, LOGIN_PATHS.admin]) {
    const allowed = fakeRoute(origin + path, 'POST', 200)
    await handleRoute(allowed, { origin, loginScope: path === LOGIN_PATHS.admin ? 'admin' : 'learner' }, () => {})
    assert.deepEqual(allowed.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['fulfill']])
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
  assert.equal(result.stderr, 'Staging journeys BLOCKED: required password missing.\n')
})


test('safe first-hop redirects cannot expose an unchecked second hop to the browser', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    for (const location of ['/', '/courses', origin + '/systems']) {
      const route = fakeRoute(origin + '/water', 'GET', status, location)
      let denied = 0
      await handleRoute(route, { origin }, () => denied++)
      assert.equal(denied, 1)
      assert.equal(route.fulfilled, undefined)
      assert.deepEqual(route.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['abort']])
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
      assert.deepEqual(route.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['abort']])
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
      const state = { loginScope: null, settleRequests: async () => {} }
      let signedIn = false
      const page = {
        evaluate: async (_fn, args) => {
          if (typeof args === 'string') { assert.equal(state.loginScope, 'logout'); logouts++; signedIn = false; return 200 }
          assert.ok(['learner', 'admin'].includes(state.loginScope)); signedIn = true; return true
        },
        context: () => ({ cookies: async () => signedIn ? [{ name: 'payload-token', value: 'fixture' }] : [] }),
        goto: async url => { if (url === origin + '/') return { status: () => 200 }; throw new Error('in-memory view failure') },
        waitForFunction: async () => {},
        waitForFunction: async () => {},
      }
      try { await work(page, state) } finally {
        assert.equal(state.loginScope, null)
        assert.equal(state.readScope, null)
      }
    }
    await assert.rejects(journey({}, config, isolated), /Viewport journey checks failed/ )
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

function observationState(overrides = {}) {
  return { origin, readScope: 'learner', denied: 0, expectedDenied: 0, expectedAbortURLs: new Set(), errors: false, initialGate: false, ...overrides }
}
function browserError(url, text = 'Failed to load resource: net::ERR_FAILED') {
  return { type: () => 'error', text: () => text, location: () => ({ url }) }
}
test('hydration view POST is aborted without forwarding; only its exact abort diagnostic is expected', async () => {
  const state = observationState()
  const url = origin + '/api/progress-action'
  const route = fakeRoute(url, 'POST', 200)
  const request = route.request()
  request.postDataJSON = () => ({ courseId: 4, lessonId: 99, action: 'view' })
  route.request = () => request
  await handleRoute(route, state, denied => recordDenial(state, denied))
  recordConsole(state, browserError(url))
  assert.deepEqual(route.calls, [['abort']])
  assert.equal(state.denied, 1)
  assert.equal(state.expectedDenied, 1)
  assert.equal(state.errors, false)
  recordConsole(state, browserError(url, 'Unrelated application error'))
  assert.equal(state.errors, true)
})
test('unexpected mutation attempts, malformed views, other courses and transport failures remain fatal', async () => {
  for (const [readScope, path, body] of [
    ['admin', '/api/progress-action', { courseId: 4, lessonId: 99, action: 'view' }],
    ['learner', '/api/progress-action', { courseId: 4, lessonId: 99, action: 'complete' }],
    ['learner', '/api/progress-action', { courseId: 1, lessonId: 99, action: 'view' }],
    ['learner', '/api/progress-action', { courseId: 4, lessonId: 99, action: 'view', extra: true }],
    ['learner', '/api/progress-action', { courseId: 4, lessonId: 0, action: 'view' }],
    ['learner', '/api/progress-action', null],
    ['learner', '/api/progress-position', { courseId: 4, lessonId: 99 }],
    ['learner', '/api/courses', {}],
  ]) {
    const state = observationState({ readScope })
    const route = fakeRoute(origin + path, 'POST', 200)
    const request = route.request(); request.postDataJSON = () => body; route.request = () => request
    await handleRoute(route, state, denied => recordDenial(state, denied))
    assert.equal(state.errors, true)
    assert.equal(state.expectedDenied, 0)
    assert.deepEqual(route.calls, [['abort']])
  }
  const state = observationState()
  recordConsole(state, browserError(origin + '/api/progress-action'))
  assert.equal(state.errors, true, 'An uncorrelated console error must fail')
  const transport = observationState()
  recordDenial(transport)
  assert.equal(transport.errors, true)
})
test('Admin hydration allows only reviewed query-free startup reads in Admin scope', async () => {
  for (const path of ['/admin/api/users/me', '/admin/api/email-job-heartbeat', '/admin/api/course-overview']) {
    for (const method of ['GET', 'HEAD']) {
      assert.equal(decide({ url: origin + path, method, readScope: 'admin' }), 'read')
      for (const readScope of [null, 'learner', 'gate']) assert.equal(decide({ url: origin + path, method, readScope }), 'block')
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(decide({ url: origin + path, method, readScope: 'admin', loginScope: 'admin' }), 'block')
    for (const suffix of ['?', '?course=4', '?next=https://gameofcreation.tech', '/4', '/']) assert.equal(decide({ url: origin + path + suffix, readScope: 'admin' }), 'block')
    const state = observationState({ readScope: 'admin' })
    const route = fakeRoute(origin + path, 'GET', 200)
    await handleRoute(route, state, denied => recordDenial(state, denied))
    assert.equal(state.errors, false)
    assert.equal(state.denied, 0)
    assert.deepEqual(route.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['fulfill']])
  }
  assert.equal(decide({ url: origin + '/admin/api/anything-else', readScope: 'admin' }), 'block')
})

test('real isolated context observes blocked hydration and closes on success or unexpected errors', async () => {
  const { isolated } = require('./context.cjs')
  for (const unexpected of [false, true]) {
    const listeners = {}
    let router, closed = false, navigations = 0
    const locator = { waitFor: async () => {}, fill: async () => {}, click: async () => {}, locator: () => locator, first: () => locator }
    const page = {
      on: (name, handler) => { listeners[name] = handler },
      setDefaultTimeout: () => {}, setDefaultNavigationTimeout: () => {},
      goto: async () => ({ status: () => ++navigations === 1 ? 401 : 200 }),
      locator: () => locator,
      waitForFunction: async () => true,
      waitForResponse: async () => ({ status: () => 200, finished: async () => {} }),
      waitForURL: async () => {}, waitForLoadState: async () => {}, waitForTimeout: async () => {},
    }
    const context = {
      on: (name, handler) => { if (name === 'page') handler(page); else listeners[name] = handler },
      routeWebSocket: async () => {},
      route: async (_pattern, handler) => { router = handler },
      newPage: async () => page,
      storageState: async () => ({ cookies: [], origins: [] }),
      close: async () => { closed = true },
    }
    const browser = { newContext: async options => {
      assert.deepEqual(options.viewport, { width: 390, height: 844 })
      assert.equal(options.serviceWorkers, 'block')
      return context
    } }
    const run = isolated(browser, { origin, secret: 'unit-fixture' }, 390, async (_page, state) => {
      state.readScope = 'learner'
      const url = origin + '/api/progress-action'
      const route = fakeRoute(url, 'POST', 200)
      const request = route.request()
      request.postDataJSON = () => ({ courseId: 4, lessonId: 99, action: 'view' })
      route.request = () => request
      await router(route)
      listeners.console(browserError(url))
      assert.deepEqual(route.calls, [['abort']])
      assert.equal(state.errors, false)
      if (unexpected) listeners.pageerror(new Error('in-memory page error'))
    })
    if (unexpected) await assert.rejects(run, /Journey checks failed/)
    else await run
    assert.equal(closed, true)
  }
})

test('learner survey-placement hydration reads only course 4 and one numeric lesson', async () => {
  const path = '/admin/api/survey-placement-list'
  const url = origin + path + '?course=4&lesson=99'
  for (const method of ['GET', 'HEAD']) assert.equal(decide({ url, method, readScope: 'learner' }), 'read')
  for (const readScope of [null, 'admin', 'gate']) assert.equal(decide({ url, readScope }), 'block')
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(decide({ url, method, readScope: 'learner', loginScope: 'learner' }), 'block')
  for (const query of ['', '?course=1&lesson=99', '?course=17530&lesson=99', '?course=4', '?course=4&lesson=0', '?course=4&lesson=-1', '?course=4&lesson=1.5', '?course=4&lesson=9007199254740992', '?course=4&lesson=99&lesson=100', '?course=4&lesson=99&extra=1', '?course=4&lesson=%39%39', '?lesson=99&course=4']) {
    assert.equal(decide({ url: origin + path + query, readScope: 'learner' }), 'block')
  }
  assert.equal(decide({ url: origin + '/admin/api/survey-placement-submit', method: 'POST', readScope: 'learner', loginScope: 'learner' }), 'block')
  const state = observationState()
  const route = fakeRoute(url, 'GET', 200)
  await handleRoute(route, state, denied => recordDenial(state, denied))
  assert.equal(state.errors, false)
  assert.equal(state.denied, 0)
  assert.deepEqual(route.calls, [['fetch', { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }, maxRedirects: 0, timeout: 30000 }], ['fulfill']])
})

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
function isolatedHarness() {
  const listeners = {}
  let router, closed = false, navigations = 0
  const locator = { waitFor: async () => {}, fill: async () => {}, click: async () => {}, locator: () => locator, first: () => locator, count: async () => 0 }
  const page = {
    on: (name, handler) => { listeners[name] = handler },
    setDefaultTimeout: () => {}, setDefaultNavigationTimeout: () => {},
    goto: async () => ({ status: () => ++navigations === 1 ? 401 : 200 }),
    locator: () => locator,
    waitForFunction: async () => true,
    waitForResponse: async () => ({ status: () => 200, finished: async () => {} }),
    waitForURL: async () => {}, waitForLoadState: async () => {},
  }
  const context = {
    on: (name, handler) => { if (name === 'page') handler(page); else listeners[name] = handler },
    routeWebSocket: async () => {},
    route: async (_pattern, handler) => { router = handler },
    newPage: async () => page,
    storageState: async () => ({ cookies: [], origins: [] }),
    close: async () => { closed = true },
  }
  return {
    browser: { newContext: async () => context },
    router: () => router,
    emit: (name, value) => listeners[name](value),
    isClosed: () => closed,
  }
}
function deferredRoute(url, deferredFetch) {
  const calls = []
  const request = { url: () => url, method: () => 'GET', redirectedFrom: () => null, allHeaders: async () => ({}) }
  return {
    calls,
    request: () => request,
    fetch: async options => { calls.push(['fetch', options]); return deferredFetch.promise },
    fulfill: async options => { calls.push(['fulfill']); return options },
    abort: async () => { calls.push(['abort']) },
  }
}
const eventTurn = () => new Promise(resolve => setImmediate(resolve))

for (const outcome of ['success', 'transport failure', 'HTTP 500']) {
  test(`final isolated drain awaits delayed request ${outcome} before snapshot and closure`, async () => {
    const { isolated } = require('./context.cjs')
    const fetchGate = deferred()
    const started = deferred()
    const harness = isolatedHarness()
    const route = deferredRoute(origin + '/courses', fetchGate)
    let completed = false
    const run = isolated(harness.browser, { origin, secret: 'unit-fixture-value' }, 390, async (_page, state) => {
      started.resolve({ routed: harness.router()(route), state })
      // Deliberately return without a manual drain: isolated must do it itself.
    })
    const checked = outcome === 'success' ? run : assert.rejects(run, /Journey checks failed/)
    checked.then(() => { completed = true }, () => { completed = true })
    const { routed, state } = await started.promise
    await eventTurn()
    assert.equal(completed, false)
    assert.equal(harness.isClosed(), false)
    if (outcome === 'transport failure') fetchGate.reject(new Error('in-memory delayed failure'))
    else fetchGate.resolve({ status: () => outcome === 'HTTP 500' ? 500 : 200, headers: () => ({}) })
    await routed
    // Fulfilled routes retain the browser barrier; failed transports abort locally.
    await eventTurn()
    assert.equal(completed, outcome === 'transport failure')
    assert.equal(harness.isClosed(), outcome === 'transport failure')
    if (outcome === 'transport failure') harness.emit('requestfailed', route.request())
    else {
      harness.emit('response', { status: () => outcome === 'HTTP 500' ? 500 : 200 })
      harness.emit('requestfinished', route.request())
    }
    await checked
    assert.equal(state.errors, outcome !== 'success')
    assert.equal(harness.isClosed(), true)
  })
}

test('drain includes newly arriving requests without resetting its absolute deadline and clears timers', async () => {
  const { isolated } = require('./context.cjs')
  const firstGate = deferred()
  const secondGate = deferred()
  const started = deferred()
  const harness = isolatedHarness()
  const first = deferredRoute(origin + '/courses', firstGate)
  const second = deferredRoute(origin + '/water', secondGate)
  mock.timers.enable({ apis: ['setTimeout'] })
  const originalClearTimeout = global.clearTimeout
  let cleared = 0
  global.clearTimeout = (...args) => { cleared++; return originalClearTimeout(...args) }
  try {
    const run = isolated(harness.browser, { origin, secret: 'unit-fixture-value' }, 390, async (_page, state) => {
      started.resolve({ firstRouted: harness.router()(first), state })
    })
    const checked = assert.rejects(run, /Routed request drain timed out/)
    const { firstRouted, state } = await started.promise
    await eventTurn()
    mock.timers.tick(10000)
    const secondRouted = harness.router()(second)
    firstGate.resolve({ status: () => 200, headers: () => ({}) })
    await firstRouted
    harness.emit('requestfinished', first.request())
    await eventTurn()
    assert.equal(harness.isClosed(), false)
    mock.timers.tick(19999)
    await eventTurn()
    assert.equal(harness.isClosed(), false)
    mock.timers.tick(1)
    await checked
    assert.equal(state.errors, true)
    assert.equal(harness.isClosed(), true)
    assert.equal(cleared, 1, 'The single deadline timer must be cleared')
    secondGate.resolve({ status: () => 200, headers: () => ({}) })
    await secondRouted
    harness.emit('requestfinished', second.request())
  } finally { global.clearTimeout = originalClearTimeout; mock.timers.reset() }
})

test('Admin dashboard waits for loading fieldset, compact overview and dashboard links before discovering optional collection', async () => {
  const release = deferred()
  const dashboardGoto = deferred()
  const gotos = []
  let ready = false
  let drainCalls = 0
  let signedIn = false
  const base = { waitFor: async () => {}, first: () => base, count: async () => 0,
    evaluateAll: async (fn, arg) => fn([], arg), locator: () => base }
  const busy = { ...base, first: () => ({ waitFor: async options => { assert.equal(options.state, 'hidden'); await release.promise; ready = true } }) }
  const waitlist = { ...base, count: async () => { assert.equal(ready, true, 'Optional collection discovered before dashboard settled'); return 1 } }
  const page = {
    evaluate: async (_fn, args) => {
      if (typeof args === 'string') { signedIn = false; return 200 }
      signedIn = true
      return true
    },
    context: () => ({ cookies: async () => signedIn ? [{ name: 'payload-token', value: 'fixture' }] : [] }),
    goto: async url => {
      gotos.push(new URL(url).pathname)
      if (gotos.length === 1) dashboardGoto.resolve()
      return { status: () => 200 }
    },
    url: () => origin + gotos.at(-1),
    waitForFunction: async () => {},
    locator: selector => {
      if (selector === 'fieldset[aria-busy="true"]') return busy
      if (selector === 'a[href="/admin/collections/course-waitlist-entries"]') return waitlist
      return base
    },
    getByRole: () => base,
  }
  const isolated = async (_browser, _config, width, work) => {
    const state = { loginScope: null, readScope: null, settleRequests: async () => { drainCalls++ } }
    await work(page, state)
  }
  const run = adminJourney({}, { origin, adminEmail: 'admin@example.invalid', secret: 'unit-fixture-value' }, isolated)
  await dashboardGoto.promise
  assert.deepEqual(gotos, ['/admin'])
  assert.equal(drainCalls, 0)
  release.resolve()
  await run
  assert.deepEqual([...new Set(gotos)], ['/admin', '/admin/collections/courses', '/admin/collections/users', '/admin/collections/course-waitlist-entries', '/'])
  assert.equal(gotos.filter(path => path === '/admin').length, 2)
  assert.ok(drainCalls >= 8)
})


test('Fetch Metadata restores same-origin navigation and subresource headers only', async () => {
  for (const [navigation, resourceType, mode, dest] of [[true, 'document', 'navigate', 'document'], [false, 'image', 'cors', 'image'], [false, undefined, 'cors', 'empty']]) {
    const route = fakeRoute(origin + '/', 'GET', 200)
    const request = route.request()
    request.isNavigationRequest = () => navigation
    request.resourceType = () => resourceType
    route.request = () => request
    await handleRoute(route, { origin }, () => assert.fail('Unexpected denial'))
    assert.deepEqual(route.calls[0][1].headers, { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': mode, 'sec-fetch-dest': dest })
  }
  const route = fakeRoute('https://images.unsplash.com/fixture.png', 'GET', 200)
  const request = route.request()
  request.resourceType = () => 'image'
  route.request = () => request
  await handleRoute(route, { origin }, () => assert.fail('Allowed image denied'))
  assert.deepEqual(route.calls[0][1].headers, {})
})

test('Fetch Metadata preserves existing values with case-insensitive header names', async () => {
  for (const headers of [
    { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
    { 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' },
    { 'SEC-FETCH-SITE': 'none' },
    { 'Sec-Fetch-Mode': 'no-cors', 'SEC-FETCH-DEST': 'script', cookie: 'fixture=value' },
  ]) {
    const route = fakeRoute(origin + '/', 'GET', 200)
    const request = route.request()
    request.allHeaders = async () => ({ ...headers })
    route.request = () => request
    await handleRoute(route, { origin }, () => assert.fail('Unexpected denial'))
    const expected = Object.keys(headers).some(name => name.toLowerCase() === 'sec-fetch-site') ? headers : { ...headers, 'sec-fetch-site': 'same-origin' }
    assert.deepEqual(route.calls[0][1].headers, expected)
  }
})

test('Admin page prefetches and Payload collection queries are GET-only and Admin-only', () => {
  const paths = ['/admin/students', '/admin/students?_rsc=abc', '/admin/waitlist-conversion', '/admin/waitlist-conversion?_rsc=abc',
    ...['courses', 'users', 'course-waitlist-entries'].flatMap(slug => [
      `/admin/api/${slug}`, `/admin/api/${slug}?depth=0&draft=true&limit=250&where%5Bid%5D%5Bin%5D=10&`])]
  for (const path of paths) {
    assert.equal(decide({ url: origin + path, readScope: 'admin' }), 'read', path)
    for (const readScope of [null, 'learner', 'gate']) assert.equal(decide({ url: origin + path, readScope }), 'block', path)
    for (const method of ['HEAD', 'POST', 'DELETE', 'PUT', 'PATCH', 'OPTIONS']) {
      assert.equal(decide({ url: origin + path, method, readScope: 'admin', loginScope: 'admin' }), 'block', method + path)
    }
  }
  for (const query of ['draft=yes', 'draft=true&draft=false', 'depth=-1', 'limit=1e9', 'page=Infinity', 'sort=__x;delete',
    'where[id][in]=', 'where[id][in]=10&where[id][in]=11', 'where[id][unknown]=10', 'delete=true', 'method=POST', 'overrideAccess=true', 'next=/admin']) {
    assert.equal(decide({ url: origin + '/admin/api/courses?' + query, readScope: 'admin' }), 'block', query)
  }
  for (const query of ['_rsc=', '_rsc=a&_rsc=b', '_rsc=a&next=/admin', 'next=/admin']) {
    assert.equal(decide({ url: origin + '/admin/students?' + query, readScope: 'admin' }), 'block', query)
  }
  assert.equal(decide({ url: origin + '/admin/api/courses?depth=1&draft=false&page=2&sort=-title&where[id][equals]=10', readScope: 'admin' }), 'read')
})
