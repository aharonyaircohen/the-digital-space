'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {fixture} = require('../../tests/fixtures/runner-session.cjs')
const {warmup, createRunnerSession, withAdminSession} = require('./runner-session.cjs')
const {ORIGIN, SESSION} = require('./staging-gate-auth.cjs')
const read = session => session.readTransport({method: 'GET', url: ORIGIN + '/api/users?where[email][equals]=owned@example.invalid'})

test('concurrent phases share one warmup, gate and admin; contexts retain isolation', async () => {
  const f = fixture()
  const contexts = Array.from({length: 4}, () => f.context())
  await Promise.all([f.session.ready(), ...contexts.map(ctx => f.session.bindAdmin(ctx)), read(f.session)])
  assert.deepEqual(f.log.health, [0, 30000, 60000])
  assert.equal(f.log.gate, 1)
  assert.equal(f.log.admin, 1)
  for (const ctx of contexts) assert.deepEqual((await ctx.cookies()).map(c => c.name), [SESSION, 'payload-token'])
  const learner = f.context()
  await f.session.attachGate(learner)
  assert.deepEqual((await learner.cookies()).map(c => c.name), [SESSION])
})

test('concurrent API and browser 401s share one refresh; further 401 cannot exceed two logins', async () => {
  const f = fixture({readStatus: (_, headers) => headers.get('Authorization') === 'JWT fixture-token-1' ? 401 : 200})
  const ctx = f.context()
  await f.session.bindAdmin(ctx)
  const results = await Promise.all([read(f.session), read(f.session), withAdminSession(ctx.request, async auth => ({status: () => auth.generation === 1 ? 401 : 200}))])
  assert.equal(f.log.admin, 2)
  assert.ok(results.every(r => (typeof r.status === 'function' ? r.status() : r.status) === 200))
  assert.equal((await ctx.cookies()).find(c => c.name === 'payload-token').value, 'fixture-token-2')
  await assert.rejects(withAdminSession(ctx, async () => ({status: 401})), /runner-admin-budget/)
  assert.equal(f.log.admin, 2)
})

for (const status of [403, 429]) test(`no replay or login refresh on ${status}`, async () => {
  const f = fixture({readStatus: () => status})
  assert.equal((await read(f.session)).status, status)
  assert.equal(f.log.reads.length, 1)
  assert.equal(f.log.admin, 1)
  const ctx = f.context(); await f.session.bindAdmin(ctx)
  let calls = 0
  await withAdminSession(ctx, async () => {calls++; return {status: () => status}})
  assert.equal(calls, 1)
  assert.equal(f.log.admin, 1)
})

for (const status of [401, 403, 429, 500]) test(`failed admin login ${status} is sticky and consumes its budget`, async () => {
  const f = fixture({loginStatus: [status]})
  await Promise.all(Array.from({length: 4}, () => assert.rejects(f.session.admin(), /runner-admin-refused/)))
  await assert.rejects(f.session.admin())
  assert.equal(f.log.admin, 1)
})

test('failed refresh is single-flight, sticky, and counted as the second login', async () => {
  const f = fixture({loginStatus: [200, 429], readStatus: () => 401})
  await Promise.all(Array.from({length: 6}, () => assert.rejects(read(f.session))))
  await assert.rejects(read(f.session))
  assert.equal(f.log.admin, 2)
  assert.equal(f.log.gate, 1)
})

test('learner session reads keep learner cookie and never receive admin authorization', async () => {
  const f = fixture()
  await f.session.readTransport({method: 'GET', url: ORIGIN + '/api/users/me?depth=0', headers: {Cookie: '__Host-tds-google-session=' + 'X'.repeat(43)}})
  assert.equal(f.log.admin, 0)
  assert.equal(f.log.reads[0].authorization, null)
  for (const [method, url] of [['POST', ORIGIN + '/api/users/login'], ['GET', ORIGIN + '/api/users'], ['GET', 'https://outside.invalid/api/users/me']]) await assert.rejects(f.session.readTransport({method, url}))
})

test('warmup failures never authenticate and bounded samples require three fast successes spanning 60s', async () => {
  const f = fixture({healthStatus: 503})
  await assert.rejects(f.session.ready(), /runner-warmup-failed/)
  await assert.rejects(f.session.admin())
  assert.equal(f.log.health.length, 10)
  assert.equal(f.log.gate, 0); assert.equal(f.log.admin, 0)
  let clock = 0, count = 0
  await warmup({now: () => clock, delay: async ms => {clock += ms}, fetchImpl: async () => {
    count++
    if (count === 2) clock += 11000 // slow 2xx resets the whole window
    return new Response(null, {status: 302})
  }})
  assert.equal(count, 5)
  assert.throws(() => createRunnerSession({env: {BASE_URL: 'https://outside.invalid'}}), /runner-origin-refused/)
})

test('failed outer gate and unsafe admin identity never fall back or leak credentials', async () => {
  for (const options of [{gateStatus: 429}, {user: {role: 'learner'}}, {user: {testUser: false}}, {user: {email: 'other@example.invalid'}}]) {
    const f = fixture(options)
    await assert.rejects(f.session.admin(), /runner-admin-refused/)
    await assert.rejects(f.session.admin())
    assert.ok(f.log.gate <= 1 && f.log.admin <= 1)
  }
})


test('visual GET preflights and the actual browser guard use the shared 401 refresh', async () => {
  const baseline = require('./visual-baseline.cjs')
  const f = fixture(), ctx = f.context()
  await f.session.bindAdmin(ctx)
  let calls = 0
  ctx.request.get = async () => {
    calls++
    const cookie = (await ctx.cookies()).find(c => c.name === 'payload-token')
    return {status: () => cookie.value === 'fixture-token-1' ? 401 : 200}
  }
  assert.equal((await baseline.requestWithSafeRedirects(ctx.request, ORIGIN + '/admin', ORIGIN)).status, 200)
  assert.equal(calls, 2)
  assert.equal(f.log.admin, 2)
  const g = fixture(), browserCtx = g.context()
  await g.session.bindAdmin(browserCtx)
  let handler, fetches = 0, fulfilled = false
  browserCtx.route = async (_, value) => {handler = value}
  await baseline.installBaselineGuard(browserCtx, 'visual-baseline:admin:fixture', ORIGIN, () => {})
  await handler({
    request: () => ({url: () => ORIGIN + '/admin', method: () => 'GET', allHeaders: async () => ({cookie: 'payload-token=stale'})}),
    fetch: async options => {fetches++; return {status: () => options.headers.cookie.includes('fixture-token-1') ? 401 : 200}},
    fulfill: async () => {fulfilled = true}, abort: async () => {throw Error('unexpected-abort')},
  })
  assert.equal(fetches, 2)
  assert.equal(g.log.admin, 2)
  assert.equal(fulfilled, true)
})


test('every warmup sample has a 60000ms timeout and failed health causes no login', async t => {
  const timeouts = []
  t.mock.method(AbortSignal, 'timeout', ms => {timeouts.push(ms); return new AbortController().signal})
  let clock = 0
  await warmup({now: () => clock, delay: async ms => {clock += ms}, fetchImpl: async () => new Response(null, {status: 200})})
  assert.deepEqual(timeouts, [60000, 60000, 60000])
})

test('learner /me categorically refuses Cookie plus Authorization before any request', async () => {
  const f = fixture()
  await assert.rejects(f.session.readTransport({method: 'GET', url: ORIGIN + '/api/users/me?depth=0',
    headers: {Cookie: '__Host-tds-google-session=' + 'X'.repeat(43), Authorization: 'JWT stale-admin'}}), /read-policy/)
  assert.equal(f.log.health.length, 0)
  assert.equal(f.log.reads.length, 0)
  assert.equal(f.log.admin, 0)
})

test('warmup hard wall aborts an in-flight health fetch at six minutes', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  let signal
  const readiness = {}
  const pending = warmup({readiness, fetchImpl: async (_, options) => {
    signal = options.signal
    return new Promise(() => {})
  }})
  const rejected = assert.rejects(pending, /runner-warmup-failed/)
  t.mock.timers.tick(360000)
  await rejected
  assert.equal(signal.aborted, true)
  assert.equal(readiness.status, 'failed')
  assert.equal(readiness.samples.length, 1)
})

test('slow failing samples and delays cannot extend the six minute budget', async () => {
  let clock = 0, calls = 0
  const readiness = {}
  await assert.rejects(warmup({readiness, now: () => clock, delay: async ms => {clock += ms}, fetchImpl: async () => {
    calls++; clock += 60000
    return new Response(null, {status: 503})
  }}), /runner-warmup-failed/)
  assert.equal(clock, 360000)
  assert.equal(calls, 4)
  assert.equal(readiness.elapsedMs, 360000)
  assert.deepEqual(readiness.samples, Array(4).fill({status: 503, elapsedMs: 60000}))
})

test('metrics count actual login POST fetches including thrown network failures', async () => {
  for (const failPath of ['/_staging-gate/login', '/admin/api/users/login']) {
    const f = fixture()
    let clock = 0
    const observed = createRunnerSession({env: f.env, now: () => clock, delay: async ms => {clock += ms},
      credentialLoader: () => ({ok: true, email: 'admin@example.invalid', password: 'fixture-only'}),
      fetchImpl: async (url, options) => {
        const path = new URL(url).pathname
        if (path === '/healthz') return new Response(null, {status: 200})
        if (path === '/_staging-gate/login' && options.method === 'GET') {
          await f.session.ready()
        }
        if (path === failPath && options.method === 'POST') throw Error('fixture network')
        return f.fetchImpl(url, options)
      }})
    assert.equal(observed.metrics().adminLoginAttempts, 0)
    await assert.rejects(observed.admin())
    const metrics = observed.metrics()
    assert.equal(metrics.gateLoginAttempts, 1)
    assert.equal(metrics.adminLoginAttempts, failPath === '/admin/api/users/login' ? 1 : 0)
    assert.equal(metrics.readiness.status, 'ready')
    assert.equal(metrics.readiness.elapsedMs, 60000)
    assert.doesNotMatch(JSON.stringify(metrics), /fixture|password|Cookie|Authorization/)
  }
})

test('fresh learner capability validates every import and cannot write native auth sessions', async () => {
  let me = {id: 20, email: 'fresh@example.invalid', role: 'learner', disabled: false}
  let reads = 0, existingWrites = 0
  const {addSessionToUser} = await import('../../node_modules/payload/dist/auth/sessions.js')
  const persistNativeLogin = () => addSessionToUser({collectionConfig: {slug: 'users', auth: {useSessions: true, tokenExpiration: 3600}},
    payload: {db: {async updateOne(input) {assert.equal(input.id, 6); assert.equal(input.data.sessions.length, 1); existingWrites++}}}, req: {}, user: {id: 6}})
  await persistNativeLogin()
  assert.equal(existingWrites, 1, 'installed Payload native login persists existing learner sessions')
  existingWrites = 0
  const f = fixture({appFetch: async (url, init) => {
    if (init.method !== 'GET' || url.pathname !== '/admin/api/users/me') {
      await persistNativeLogin(); throw Error('native-auth-would-persist-session')
    }
    const headers = new Headers(init.headers)
    assert.equal(headers.has('Authorization'), false)
    assert.ok(headers.get('Cookie').includes('__Host-tds-google-session='))
    reads++
    return Response.json({user: me})
  }})
  await assert.rejects(f.session.attachLearner(f.context()), /unavailable/)
  f.session.adoptEnrollmentLearner({id: 20, email: me.email, cookie: {name: '__Host-tds-google-session', value: 'X'.repeat(43)}})
  for (let i = 0; i < 20; i++) {
    const ctx = f.context()
    const diagnostic = await f.session.attachLearner(ctx)
    assert.equal(diagnostic.identityOk, true)
    assert.deepEqual((await ctx.cookies()).map(c => c.name), ['__Host-staging-gate', '__Host-tds-google-session'])
  }
  for (const change of [{id: 6}, {email: 'other@example.invalid'}, {role: 'admin'}, {disabled: true}]) {
    const previous = me; me = {...me, ...change}
    const ctx = f.context()
    await assert.rejects(f.session.attachLearner(ctx), /refused/)
    assert.deepEqual(await ctx.cookies(), [])
    me = previous
  }
  assert.equal(reads, 24)
  assert.equal(existingWrites, 0)
  assert.equal(f.log.gate, 1)
  assert.equal(f.log.admin, 0)
  const signedOut = f.context(); await f.session.attachGate(signedOut)
  assert.deepEqual((await signedOut.cookies()).map(c => c.name), ['__Host-staging-gate'])
  assert.ok(!JSON.stringify(f.session.metrics()).includes(me.email))
})
