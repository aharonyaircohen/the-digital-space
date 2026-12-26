'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { STAGING_ORIGIN: origin } = require('./guard.cjs')
const { requestDecision, handleRoute } = require('./request-policy.cjs')
const { isolated, createGateSession } = require('./context.cjs')
const decide = (url, options = {}) => requestDecision({ origin, url, method: 'GET', ...options })

test('route-group parentheses are limited to Next static assets with no query or traversal', () => {
  for (const path of ['/_next/static/chunks/app/(landing)/layout-abc.js', '/_next/static/chunks/app/(learner)/learn/page-abc.js', '/_next/static/css/(landing)/abc.css']) {
    for (const method of ['GET', 'HEAD']) assert.equal(decide(origin + path, { method }), 'read')
    for (const suffix of ['?', '?v=1', '?_rsc=a', '#x']) assert.equal(decide(origin + path + suffix), 'block')
  }
  for (const path of ['/_next/static/%28landing%29/a.js', '/_next/static/a/../b.js', '/_next/static/a/./b.js', '/_next/static/a..js', '/_next/static/../static/b.js', '/_next/static/a\\b.js', '/_next/static/a.js?x=1', '/_next/static/a.mp4', '/images/(landing)/a.png', '/fonts/(landing)/a.woff2', '/(landing)/about']) assert.equal(decide(origin + path), 'block', path)
})

test('reviewed about and learn documents support only existing strict prefetch keys', () => {
  for (const path of ['/about', '/learn']) {
    for (const method of ['GET', 'HEAD']) {
      for (const query of ['', '?_rsc=abc_-123', '?_rsc=' + 'a'.repeat(128)]) assert.equal(decide(origin + path + query, { method }), 'read')
    }
    for (const query of ['?_rsc=', '?_rsc=' + 'a'.repeat(129), '?_rsc=%2F', '?_rsc=a&_rsc=b', '?_rsc=a&other=b', '?lesson=1', '?next=%2Flearn']) assert.equal(decide(origin + path + query), 'block')
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal(decide(origin + path, { method }), 'block')
  }
  assert.equal(decide(origin + '/unknown?_rsc=a'), 'block')
})

test('external reads require exact HTTPS reviewed image hosts and image resource type', async () => {
  const hosts = ['images.unsplash.com', 'i.ytimg.com', 'img.youtube.com', 'gravatar.com', 'www.gravatar.com', 'secure.gravatar.com', 'a.b.gravatar.com']
  for (const host of hosts) {
    const url = `https://${host}/image.jpg?w=100`
    for (const method of ['GET', 'HEAD']) assert.equal(decide(url, { method, resourceType: 'image' }), 'read')
    for (const resourceType of [null, 'script', 'media', 'document', 'fetch', 'xhr', 'stylesheet']) assert.equal(decide(url, { resourceType }), 'block')
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(decide(url, { resourceType: 'image', method }), 'block')
    assert.equal(decide(url, { resourceType: 'image', redirected: true }), 'block')
    for (const bad of [`http://${host}/a.jpg`, `https://${host}:443/a.jpg`, `https://${host}:444/a.jpg`, `https://user@${host}/a.jpg`, `https://${host}.evil.invalid/a.jpg`, `https://${host}./a.jpg`]) assert.equal(decide(bad, { resourceType: 'image' }), 'block')
  }
  for (const host of ['unsplash.com', 'www.images.unsplash.com', 'youtube.com', 'evilgravatar.com', 'gravatar.com.evil.invalid', 'evil.invalid']) assert.equal(decide(`https://${host}/a.jpg`, { resourceType: 'image' }), 'block')
  for (const url of [origin + '/_next/image?url=https%3A%2F%2Fimages.unsplash.com%2Fa.jpg', 'https://%69mages.unsplash.com/a.jpg', 'https://IMAGES.UNSPLASH.COM/a.jpg']) assert.equal(decide(url, { resourceType: 'image' }), 'block')
  // Exercise the real transport adapter, not just the decision function.
  for (const resourceType of ['image', 'script', 'media']) {
    const calls = []
    const request = { url: () => 'https://i.ytimg.com/vi/fixture/hqdefault.jpg', method: () => 'GET', resourceType: () => resourceType, redirectedFrom: () => null, allHeaders: async () => ({}) }
    const route = { request: () => request, fetch: async options => { assert.equal(options.maxRedirects, 0); calls.push('fetch'); return { status: () => 200 } }, fulfill: async () => calls.push('fulfill'), abort: async () => calls.push('abort') }
    await handleRoute(route, { origin }, () => calls.push('denied'))
    assert.deepEqual(calls, resourceType === 'image' ? ['fetch', 'fulfill'] : ['denied', 'abort'])
  }
})

// Offline browser double: asserts storageState is never given a file path and
// snapshots before any journey identity can enter the context.
function gateHarness({ restoredStatus = 200, staleForm = false, bootstrapStatus = 200 } = {}) {
  const saved = { cookies: [{ name: 'fixture-gate', value: 'fixture', domain: new URL(origin).hostname, path: '/' }], origins: [] }
  const metrics = { contexts: 0, logins: 0, snapshots: 0, closed: 0, work: 0 }
  const browser = { newContext: async options => {
    const first = ++metrics.contexts === 1
    assert.equal(Object.hasOwn(options, 'storageState'), !first)
    if (!first) assert.deepEqual(options.storageState, saved)
    const handlers = {}
    let navigations = 0, journeyIdentity = false
    const currentStorage = structuredClone(saved)
    const gate = {
      waitFor: async ({ state }) => {
        if (state === 'visible') assert.equal(first, true)
        if (state === 'hidden' && staleForm) throw new Error('Gate form still visible.')
      },
      locator: selector => ({
        fill: async () => { assert.equal(selector, 'input[name="password"]'); assert.equal(first, true) },
        click: async () => { assert.equal(first, true); metrics.logins++ },
      }),
    }
    const visible = { waitFor: async () => {}, first: () => visible }
    const page = {
      on: (name, fn) => { handlers[name] = fn },
      markJourney: () => { journeyIdentity = true; currentStorage.cookies.push({ name: 'payload-token', value: 'fixture' }) },
      emitResponse: status => handlers.response({ status: () => status, request: () => ({ isNavigationRequest: () => false }), url: () => origin + '/courses' }),
      setDefaultTimeout: () => {}, setDefaultNavigationTimeout: () => {},
      goto: async () => {
        const status = first && ++navigations === 1 ? 401 : first ? bootstrapStatus : restoredStatus
        handlers.response({ status: () => status, request: () => ({ isNavigationRequest: () => true }), url: () => origin + '/' })
        return { status: () => status }
      },
      locator: selector => selector.startsWith('form[') ? gate : visible,
      waitForFunction: async () => {}, waitForResponse: async () => ({ status: () => 200, finished: async () => {} }),
      waitForURL: async () => {}, waitForLoadState: async () => {},
    }
    return {
      on: (name, fn) => { if (name === 'page') fn(page); else handlers[name] = fn },
      routeWebSocket: async () => {}, route: async () => {}, newPage: async () => page,
      storageState: async (...args) => { assert.deepEqual(args, []); assert.equal(journeyIdentity, false); metrics.snapshots++; return structuredClone(currentStorage) },
      close: async () => { metrics.closed++ },
      // page identity is deliberately not copied back to the saved gate state.
    }
  } }
  const work = async (page, state) => {
    metrics.work++
    assert.equal(state.initialGate, false)
    page.markJourney()
  }
  return { browser, metrics, work }
}

test('eight isolated contexts use one in-memory gate login and pre-journey snapshot', async () => {
  const { browser, metrics, work } = gateHarness()
  const config = { origin, secret: 'unit-fixture', gateSession: createGateSession() }
  for (let index = 0; index < 8; index++) await isolated(browser, config, index % 2 ? 390 : 1280, work)
  assert.deepEqual(metrics, { contexts: 8, logins: 1, snapshots: 1, closed: 8, work: 8 })
})

test('restored contexts reject 401, 429, 5xx and a visible gate form without retrying login', async () => {
  for (const options of [{ restoredStatus: 401 }, { restoredStatus: 429 }, { restoredStatus: 500 }, { staleForm: true }]) {
    const harness = gateHarness(options)
    const config = { origin, secret: 'unit-fixture', gateSession: createGateSession() }
    // stale form applies to both contexts, so bootstrap separately for that case.
    if (options.staleForm) {
      const good = gateHarness()
      await isolated(good.browser, config, 1280, good.work)
      // Advance the double to represent a subsequent context.
      harness.metrics.contexts = 1
    } else await isolated(harness.browser, config, 1280, harness.work)
    await assert.rejects(isolated(harness.browser, config, 390, harness.work), /Gate/)
    assert.equal(harness.metrics.logins, options.staleForm ? 0 : 1)
  }
})

test('failed bootstrap refuses subsequent gate attempts and closes its context', async () => {
  const { browser, metrics, work } = gateHarness({ bootstrapStatus: 429 })
  const config = { origin, secret: 'unit-fixture', gateSession: createGateSession() }
  await assert.rejects(isolated(browser, config, 1280, work), /Gate check failed/)
  await assert.rejects(isolated(browser, config, 390, work), /refusing another login/)
  assert.equal(metrics.contexts, 1)
  assert.equal(metrics.logins, 1)
  assert.equal(metrics.closed, 1)
  assert.equal(config.gateSession.storageState, null)
})


test('later 401 and 5xx responses remain fatal after gate reuse', async () => {
  for (const status of [401, 500, 503]) {
    const { browser, metrics, work } = gateHarness()
    const config = { origin, secret: 'unit-fixture', gateSession: createGateSession() }
    await isolated(browser, config, 1280, work)
    await assert.rejects(isolated(browser, config, 390, async page => page.emitResponse(status)), /Journey checks failed/)
    assert.equal(metrics.logins, 1)
    assert.equal(metrics.closed, 2)
  }
})

test('runner passes the same gate session to all four journey dispatches', () => {
  const { spawnSync } = require('node:child_process')
  const preload = `
    const assert = require('node:assert/strict');
    const Module = require('node:module'); const load = Module._load;
    let session, count = 0;
    const journey = async (_browser, config) => {
      assert.ok(config.gateSession);
      if (!session) session = config.gateSession;
      assert.equal(config.gateSession, session);
      count++;
    };
    Module._load = function(id, ...args) {
      if (id === './journeys.cjs') return { publicPagesJourney: journey, learnerCourseJourney: journey, realCourseJourney: journey, adminJourney: journey };
      if (id === 'playwright') return { chromium: { launch: async () => ({ close: async () => { assert.equal(count, 4) } }) } };
      return load.call(this, id, ...args);
    };
    process.argv = [process.execPath, ${JSON.stringify(require.resolve('./run.cjs'))}];
    require(${JSON.stringify(require.resolve('./run.cjs'))});`;
  const result = spawnSync(process.execPath, ['-e', preload], { encoding: 'utf8', timeout: 5000,
    env: { PATH: process.env.PATH, WEB_APPS_PASSWORD: 'unit-fixture', STAGING_LEARNER_EMAIL: 'learner@example.invalid', STAGING_ADMIN_EMAIL: 'admin@example.invalid' } })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.match(/PASS/g)?.length, 4)
})

test('role passwords override independently, default when unset, and fail closed', () => {
  const { credentialsFromEnv } = require('./credentials.cjs')
  assert.deepEqual(credentialsFromEnv({ WEB_APPS_PASSWORD: 'fallback' }), {
    gatePassword: 'fallback', learnerPassword: 'fallback', adminPassword: 'fallback',
  })
  const env = { STAGING_GATE_PASSWORD: 'gate-fixture', STAGING_LEARNER_PASSWORD: 'learner-fixture', STAGING_ADMIN_PASSWORD: 'admin-fixture' }
  assert.deepEqual(credentialsFromEnv(env), { gatePassword: 'gate-fixture', learnerPassword: 'learner-fixture', adminPassword: 'admin-fixture' })
  for (const key of Object.keys(env)) {
    assert.throws(() => credentialsFromEnv({ ...env, [key]: undefined }), /missing/)
    for (const blank of ['', ' ']) assert.throws(() => credentialsFromEnv({ ...env, WEB_APPS_PASSWORD: 'fallback', [key]: blank }), /missing/)
  }
})

test('authentication selects role password and retains identity and cookie assertions', async () => {
  const { authenticate } = require('./journeys.cjs')
  for (const scope of ['learner', 'admin']) {
    const config = { origin, learnerEmail: 'learner@example.invalid', adminEmail: 'admin@example.invalid', learnerPassword: 'learner-fixture', adminPassword: 'admin-fixture' }
    const state = { loginScope: null }
    const page = { evaluate: async (_fn, args) => { assert.equal(args.password, config[scope + 'Password']); assert.equal(args.role, scope); return true }, context: () => ({ cookies: async () => [{ name: 'payload-token', value: 'fixture' }] }) }
    await authenticate(page, config, state, scope)
    assert.equal(state.loginScope, null)
    page.evaluate = async () => false
    await assert.rejects(authenticate(page, config, state, scope), /identity/)
    page.evaluate = async () => true
    page.context = () => ({ cookies: async () => [] })
    await assert.rejects(authenticate(page, config, state, scope))
    assert.equal(state.loginScope, null)
  }
})

test('Admin leaves document and drains late relationship reads before revoking cookie', async () => {
  const { logout } = require('./journeys.cjs')
  const calls = []
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const state = { readScope: 'admin', loginScope: null, settleRequests: async () => { calls.push('drain'); await pending; calls.push('finished') } }
  const page = {
    goto: async url => { assert.equal(url, origin + '/'); calls.push('leave-admin'); return { status: () => 200 } },
    waitForFunction: async () => { calls.push('idle') },
    evaluate: async () => { assert.equal(state.loginScope, 'logout'); calls.push('logout'); return 200 },
    context: () => ({ cookies: async () => [] }),
  }
  const result = logout(page, { origin }, state)
  while (!calls.includes('drain')) await Promise.resolve()
  assert.deepEqual(calls, ['leave-admin', 'idle', 'drain'])
  finish(); await result
  assert.deepEqual(calls, ['leave-admin', 'idle', 'drain', 'finished', 'logout'])
  assert.equal(state.loginScope, null)
  assert.equal(state.readScope, 'admin')
  state.settleRequests = async () => { throw Error('drain failed') }
  await assert.rejects(logout(page, { origin }, state), /drain failed/)
  assert.equal(calls.filter(call => call === 'logout').length, 1)
})

test('failed authentication is preserved at both widths without logout or journey work', async () => {
  const { authenticatedJourney } = require('./journeys.cjs')
  const widths = []
  const states = []
  const config = { origin, adminEmail: 'admin@example.invalid', adminPassword: 'fixture' }
  await assert.rejects(authenticatedJourney(null, config, async (_browser, _config, width, work) => {
    widths.push(width)
    const state = { settleRequests: async () => {} }
    states.push(state)
    const page = {
      evaluate: async (_fn, args) => { assert.equal(args.path, '/api/users/login'); return false },
      waitForFunction: async () => {},
      goto: async () => { assert.fail('Unauthenticated logout navigation') },
    }
    await work(page, state)
  }, 'admin', async () => assert.fail('Unauthenticated journey work')), error => {
    assert.equal(error.errors.length, 2)
    for (const viewport of error.errors) assert.match(viewport.cause.message, /Authentication identity check failed/)
    return true
  })
  assert.deepEqual(widths, [1280, 390])
  for (const state of states) {
    assert.equal(state.readScope, null)
    assert.equal(state.loginScope, null)
  }
})

test('primary journey, drain and logout errors all survive cleanup at both widths', async () => {
  const { authenticatedJourney } = require('./journeys.cjs')
  const primary = new Error('Primary course failure')
  const drain = new Error('Drain failure')
  let logoutCalls = 0
  await assert.rejects(authenticatedJourney(null, { origin, learnerEmail: 'learner@example.invalid', learnerPassword: 'fixture' },
    async (_browser, _config, _width, work) => {
      const state = { settleRequests: async () => { throw drain } }
      const page = {
        evaluate: async (_fn, args) => {
          if (typeof args === 'object') return true
          assert.equal(args, '/api/users/logout'); logoutCalls++; return 400
        },
        context: () => ({ cookies: async () => [{ name: 'payload-token', value: 'fixture' }] }),
        waitForFunction: async () => {},
      }
      try { await work(page, state) } finally { assert.equal(state.readScope, null); assert.equal(state.loginScope, null) }
    }, 'learner', async () => { throw primary }), error => {
      for (const viewport of error.errors) {
        assert.equal(viewport.cause.errors[0], primary)
        assert.equal(viewport.cause.errors[1], drain)
        assert.match(viewport.cause.errors[2].message, /Logout failed/)
      }
      return true
    })
  assert.equal(logoutCalls, 2)
})

test('successful logout still rejects a surviving authentication cookie', async () => {
  const { logout } = require('./journeys.cjs')
  const state = { readScope: 'learner', loginScope: null }
  const page = { evaluate: async () => 200, context: () => ({ cookies: async () => [{ name: 'payload-token', value: 'fixture' }] }) }
  await assert.rejects(logout(page, { origin }, state), { code: 'ERR_ASSERTION' })
  assert.equal(state.loginScope, null)
})

test('authenticated journey runs work, drains, logs out and clears scope at both widths', async () => {
  const { authenticatedJourney } = require('./journeys.cjs')
  const calls = []
  await authenticatedJourney(null, { origin, learnerEmail: 'learner@example.invalid', learnerPassword: 'fixture' },
    async (_browser, _config, width, work) => {
      let signedIn = false
      const state = { settleRequests: async () => { calls.push([width, 'drain']) } }
      const page = {
        evaluate: async (_fn, args) => {
          signedIn = typeof args === 'object'
          calls.push([width, signedIn ? 'login' : 'logout'])
          return signedIn ? true : 200
        },
        context: () => ({ cookies: async () => signedIn ? [{ name: 'payload-token', value: 'fixture' }] : [] }),
        waitForFunction: async () => {},
      }
      await work(page, state)
      assert.equal(state.readScope, null)
      assert.equal(state.loginScope, null)
    }, 'learner', async (_page, _config, width, state) => {
      assert.equal(state.readScope, 'learner')
      calls.push([width, 'work'])
    })
  assert.deepEqual(calls, [1280, 390].flatMap(width => ['login', 'work', 'drain', 'logout'].map(step => [width, step])))
})
