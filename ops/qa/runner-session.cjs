'use strict'
// Run-scoped authentication. Metrics expose counts/timings only; credentials remain private.
const gate = require('./staging-gate-auth.cjs')
const http = require('./google-registration-http.cjs')
const {loadAdminCredentials, adminIdentity} = require('./visual-baseline-admin.cjs')
const bindings = new WeakMap()
const refuse = reason => { throw Error(reason) }

async function warmup({fetchImpl, now = () => performance.now(), delay = ms => new Promise(resolve => setTimeout(resolve, ms)), readiness = {}}) {
  const began = now(), deadline = began + 360000
  Object.assign(readiness, {status: 'running', elapsedMs: 0, samples: []})
  const total = new AbortController()
  let rejectDeadline
  const expired = new Promise((_, reject) => { rejectDeadline = reject })
  const timer = setTimeout(() => {
    total.abort()
    rejectDeadline(Error('runner-warmup-failed'))
  }, 360000)
  const bounded = task => Promise.race([task, expired])
  let first, consecutive = 0
  try {
    // Public health route only; both each request and the whole warmup are bounded.
    for (let attempt = 0; attempt < 10 && now() < deadline; attempt++) {
      const started = now()
      let good = false, status = null
      try {
        const signal = AbortSignal.any([AbortSignal.timeout(60000), total.signal])
        await bounded((async () => {
          const response = await fetchImpl(new URL(gate.ORIGIN + '/healthz'), {
            method: 'GET', redirect: 'manual', signal,
          })
          status = response.status
          await response.body?.cancel()
        })())
        good = status >= 200 && status < 400 && now() - started <= 10000
      } catch { /* Failed or slow health resets the consecutive sample window. */ }
      readiness.samples.push({status, elapsedMs: Math.max(0, now() - started)})
      if (total.signal.aborted || now() >= deadline) break
      if (good) {
        if (!consecutive) first = started
        consecutive++
        if (consecutive >= 3 && now() - first >= 60000) {
          readiness.status = 'ready'
          return
        }
      } else { consecutive = 0; first = undefined }
      if (attempt < 9) await bounded(delay(Math.min(30000, Math.max(0, deadline - now()))))
    }
    refuse('runner-warmup-failed')
  } finally {
    clearTimeout(timer)
    total.abort()
    readiness.elapsedMs = Math.max(0, now() - began)
    if (readiness.status !== 'ready') readiness.status = 'failed'
  }
}

function createRunnerSession({env = process.env, fetchImpl = globalThis.fetch, credentialLoader = loadAdminCredentials, now, delay} = {}) {
  if (!http.checkOrigin(env.BASE_URL || gate.ORIGIN).ok) refuse('runner-origin-refused')
  const counters = {gateLoginAttempts: 0, adminLoginAttempts: 0}
  const readiness = {status: 'not-started', elapsedMs: 0, samples: []}
  const observedFetch = (url, options) => {
    if (options?.method === 'POST') {
      const path = new URL(url).pathname
      if (path === gate.LOGIN) counters.gateLoginAttempts++
      if (path === '/admin/api/users/login') counters.adminLoginAttempts++
    }
    return fetchImpl(url, options)
  }
  const metrics = () => ({...counters, readiness: {...readiness, samples: readiness.samples.map(sample => ({...sample}))}})
  const gateHeaders = gate.createGateClient(observedFetch, env)
  let readyPromise, adminPromise, refreshPromise, refreshingGeneration, current, attempts = 0
  const ready = () => readyPromise ||= (async () => {
    await warmup({fetchImpl: observedFetch, now, delay, readiness})
    await gateHeaders({})
  })()
  async function gateCookies() {
    await ready()
    const cookie = (await gateHeaders({})).get('Cookie')
    return cookie ? [{name: gate.SESSION, value: cookie.slice((gate.SESSION + '=').length),
      url: gate.ORIGIN, httpOnly: true, secure: true, sameSite: 'Lax'}] : []
  }
  async function attachGate(ctx) { await ctx.addCookies(await gateCookies()) }
  async function request(url, options) {
    await ready()
    return observedFetch(new URL(url), {...options, headers: await gateHeaders(options.headers),
      redirect: 'manual', signal: AbortSignal.timeout(60000)})
  }
  async function json(response) {
    const text = await response.text()
    if (Buffer.byteLength(text) > http.MAX_BODY_BYTES) refuse('runner-admin-refused')
    try { return JSON.parse(text) } catch { refuse('runner-admin-refused') }
  }
  async function authenticate() {
    // Count before any I/O. Failed attempts consume the same lifetime budget.
    if (++attempts > 2) refuse('runner-admin-budget')
    await ready()
    const credentials = credentialLoader({target: 'staging', baseUrl: gate.ORIGIN,
      checkRequest: ({target, baseUrl}) => ({ok: target === 'staging' && http.checkOrigin(baseUrl).ok})})
    if (!credentials.ok) refuse('runner-admin-refused')
    const response = await request(gate.ORIGIN + '/admin/api/users/login', {method: 'POST',
      headers: {Origin: gate.ORIGIN, 'Content-Type': 'application/json'},
      body: JSON.stringify({email: credentials.email, password: credentials.password})})
    if (response.status !== 200) refuse('runner-admin-refused')
    const body = await json(response)
    if (typeof body.token !== 'string' || !/^[A-Za-z0-9._-]{1,8192}$/.test(body.token)) refuse('runner-admin-refused')
    if (!adminIdentity(body, credentials.email).ok) refuse('runner-admin-refused')
    const me = await request(gate.ORIGIN + '/admin/api/users/me', {method: 'GET',
      headers: {Origin: gate.ORIGIN, Authorization: 'JWT ' + body.token}})
    if (me.status !== 200) refuse('runner-admin-refused')
    const identity = adminIdentity(await json(me), credentials.email)
    if (!identity.ok) refuse('runner-admin-refused')
    current = {token: body.token, identity, email: credentials.email, generation: attempts}
    return current
  }
  const admin = () => adminPromise ||= authenticate().catch(() => refuse('runner-admin-refused'))
  async function refresh(generation) {
    await admin()
    if (current.generation !== generation) return admin()
    if (refreshPromise && refreshingGeneration === generation) return refreshPromise
    // Replace synchronously: concurrent 401s join this one promise, even on failure.
    if (attempts >= 2) refuse('runner-admin-budget')
    refreshingGeneration = generation
    refreshPromise = adminPromise = authenticate().catch(() => refuse('runner-admin-refused'))
    return refreshPromise
  }
  async function adminCookies(ctx) {
    const auth = await admin()
    await attachGate(ctx)
    await ctx.addCookies([{name: 'payload-token', value: auth.token, url: gate.ORIGIN,
      httpOnly: true, secure: true, sameSite: 'Lax'}])
    return auth
  }
  async function bindAdmin(ctx) {
    const auth = await adminCookies(ctx)
    bindings.set(ctx, {session: api, ctx})
    bindings.set(ctx.request, {session: api, ctx})
    return { ...auth.identity, expectedEmail: auth.email }
  }
  async function adminOperation(send, ctx) {
    const auth = await admin()
    if (ctx) await adminCookies(ctx)
    let response = await send(auth)
    const status = typeof response.status === 'function' ? response.status() : response.status
    if (status !== 401) return response
    await refresh(auth.generation)
    if (ctx) await adminCookies(ctx)
    response = await send(await admin())
    return response // At most one replay, GETs only; never retry 403/429.
  }
  async function readTransport(input) {
    const url = new URL(input.url)
    if (input.method !== 'GET' || !url.pathname.startsWith('/api/') || !http.requestAllowed('GET', url)) refuse('read-policy')
    url.pathname = '/admin' + url.pathname
    const headers = new Headers(input.headers)
    // A learner session /me read must never acquire admin authority.
    const isLearner = headers.has('Cookie')
    if (isLearner && (!/^__Host-tds-google-session=[\w-]{43}$/.test(headers.get('Cookie'))
      || url.pathname !== '/admin/api/users/me' || headers.has('Authorization'))) refuse('read-policy')
    const send = async auth => {
      const outgoing = new Headers(headers)
      if (auth) outgoing.set('Authorization', 'JWT ' + auth.token)
      const response = await request(url, {method: 'GET', headers: outgoing})
      const body = await response.text()
      if (Buffer.byteLength(body) > http.MAX_BODY_BYTES) refuse('read-size')
      return {status: response.status, body, headers: response.headers, setCookies: []}
    }
    return isLearner ? send() : adminOperation(send)
  }
  // Adopted only by the completed enrollment lifecycle; never serialized or saved.
  let learner
  function adoptEnrollmentLearner({id, email, cookie}) {
    if (learner || !Number.isSafeInteger(id) || id <= 0 || [4, 6].includes(id)
      || !/^[^@]+@example\.invalid$/.test(email) || cookie?.name !== http.SESSION_COOKIE
      || !/^[\w-]{43}$/.test(cookie.value)) refuse('runner-learner-refused')
    learner = {id, email, cookie: {name: http.SESSION_COOKIE, value: cookie.value,
      url: gate.ORIGIN, httpOnly: true, secure: true, sameSite: 'Lax'}}
  }
  function withLearnerIdentity(use) {
    if (!learner) refuse('runner-learner-unavailable')
    return use({id: learner.id, email: learner.email})
  }
  async function attachLearner(ctx) {
    if (!learner) refuse('runner-learner-unavailable')
    // Independent GET before each import. Never send admin authorization.
    const response = await readTransport({method: 'GET', url: gate.ORIGIN + '/api/users/me',
      headers: {Cookie: http.SESSION_COOKIE + '=' + learner.cookie.value}})
    let user
    try { user = JSON.parse(response.body).user } catch { refuse('runner-learner-refused') }
    if (response.status !== 200 || user?.id !== learner.id || user.email !== learner.email
      || user.role !== 'learner' || user.disabled !== false) refuse('runner-learner-refused')
    await attachGate(ctx)
    await ctx.addCookies([{...learner.cookie}])
    return {stage: 'session-reuse', postCount: 0, postStatus: null, sessionCookiePresent: true,
      identitySource: 'users-me', identityEmailMatch: true, identityRoleLearner: true,
      identityIdMatch: true, identityOk: true, ok: true}
  }
  const api = {adoptEnrollmentLearner, withLearnerIdentity, attachLearner, metrics, ready, attachGate, gateCookies, admin, bindAdmin, adminOperation, readTransport}
  return api
}

async function withAdminSession(owner, send) {
  const bound = bindings.get(owner)
  return bound ? bound.session.adminOperation(send, bound.ctx) : send()
}
module.exports = {warmup, createRunnerSession, withAdminSession}
