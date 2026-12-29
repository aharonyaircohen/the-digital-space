'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const {createRunnerSession} = require('../../ops/qa/runner-session.cjs')
const gate = require('../../ops/qa/staging-gate-auth.cjs')
function fixture(options = {}) {
  let clock = 0
  const log = {health: [], gate: 0, admin: 0, reads: [], identities: new Set(), phases: []}
  const email = 'admin@example.invalid'
  const user = {email, role: 'admin', disabled: false, testUser: true, name: 'Fixture Admin'}
  const env = {BASE_URL: gate.ORIGIN, STAGING_GATE_ENABLED: '1', STAGING_GATE_PASSWORD: 'fixture-only'}
  const fetchImpl = async (input, init) => {
    const url = new URL(input), headers = new Headers(init.headers)
    assert.equal(url.origin, gate.ORIGIN)
    assert.equal(init.redirect, 'manual')
    assert.ok(init.signal instanceof AbortSignal)
    if (url.pathname === '/healthz') {
      assert.equal(headers.has('Cookie'), false)
      assert.equal(headers.has('Authorization'), false)
      log.health.push(clock)
      return new Response(null, {status: options.healthStatus || 200})
    }
    assert.ok(log.health.length >= 3 && clock >= 60000, 'no login before warmup')
    if (url.pathname === gate.LOGIN && init.method === 'GET') {
      const csrf = 'fixture.csrf.signature'
      return new Response(`<form action="${gate.LOGIN}" method="post"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="next" value="/admin/api/users/login"><input id="gate-password" name="password" type="password" autocomplete="current-password" required maxlength="1024"></form>`,
        {status: 401, headers: {'Content-Type': 'text/html', 'Set-Cookie': `${gate.CSRF}=${csrf}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`}})
    }
    if (url.pathname === gate.LOGIN) {
      log.gate++
      const headers = new Headers({location: '/admin/api/users/login'})
      headers.append('Set-Cookie', `${gate.SESSION}=fixture.access.signature; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`)
      headers.append('Set-Cookie', `${gate.CSRF}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`)
      return new Response(null, {status: options.gateStatus || 303, headers})
    }
    assert.ok(headers.get('Cookie')?.includes(gate.SESSION + '=fixture.access.signature'))
    if (url.pathname === '/admin/api/users/login') {
      log.admin++
      assert.equal(init.method, 'POST')
      return Response.json({token: 'fixture-token-' + log.admin, user: {...user, ...options.user}}, {status: options.loginStatus?.[log.admin - 1] || 200})
    }
    if (url.pathname === '/admin/api/users/me' && headers.has('Authorization')) return Response.json({user})
    if (options.appFetch) return options.appFetch(url, init)
    if (url.pathname === '/auth/google/callback') {
      log.identities.add(url.searchParams.get('code'))
      return new Response(null, {status: 303})
    }
    log.reads.push({authorization: headers.get('Authorization'), cookie: headers.get('Cookie')})
    return Response.json({docs: []}, {status: options.readStatus ? options.readStatus(log.reads.length, headers) : 200})
  }
  const session = createRunnerSession({env, fetchImpl, now: () => clock, delay: async ms => {clock += ms},
    credentialLoader: () => ({ok: true, email, password: 'fixture-only'})})
  function context() {
    const jar = new Map()
    return {request: {}, async addCookies(cookies) {for (const cookie of cookies) jar.set(cookie.name, cookie)}, async cookies() {return [...jar.values()]}}
  }
  return {session, fetchImpl, log, env, context}
}
module.exports = {fixture}
