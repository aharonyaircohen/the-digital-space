// Synthetic and disposable only. Exact production controllers, real Payload/PostgreSQL, mocked provider.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { renderToStaticMarkup } from 'react-dom/server'
import { getPayload, handleEndpoints } from 'payload'
import config from '../payload.config'
import { buildGoogleHandlers, type GoogleAuditOutcome } from '../auth/google-handlers'
import { googleAttemptCookie, googleSessionCookie, store } from '../auth/google-store'
import { googlePilot } from '../auth/google-config'
import { logoutLearner } from '../auth/learner-logout'
import LoginPage from '../app/(learner)/login/page'

const payload = await getPayload({config})
const origin = 'https://tdspace.onrender.com'
const clientID = '123-fixture.apps.googleusercontent.com'
const email = 'google-learner@example.invalid'
const adminEmail = 'google-admin-collision@example.invalid'
const password = 'throwaway-fixture-only-password'
const initialGeneration = 'fixture_initial_generation'
const rotated = 'fixture_rotated_generation'
const readmitted = 'fixture_readmitted_generation'
const outcomes: GoogleAuditOutcome[] = []
let nextClaims: Record<string, unknown> = {}
const handlers = buildGoogleHandlers({
  config: googlePilot,
  verify: async () => nextClaims,
  async store(settings) { return store(payload, settings.generation) },
  audit(outcome) { outcomes.push(outcome) },
})
const server = createServer(async (request, response) => {
  const routes = {'/auth/google/attempt': handlers.attempt, '/auth/google/callback': handlers.callback, '/auth/google/logout': handlers.logout} as Record<string, typeof handlers.attempt>
  const route = routes[request.url || '']
  if (request.method !== 'POST' || !route) return response.writeHead(404).end()
  const chunks = []
  for await (let chunk of request) chunks.push(chunk)
  const result = await route(new Request(origin + request.url, {method: request.method, headers: request.headers as Record<string,string>, body: Buffer.concat(chunks)}))
  for (const [key, val] of result.headers) if (key !== 'set-cookie') response.setHeader(key, val)
  if (result.headers.getSetCookie().length) response.setHeader('Set-Cookie', result.headers.getSetCookie())
  response.writeHead(result.status).end(await result.text())
})
try {
  assert.equal((await payload.count({collection: 'users'})).totalDocs, 0, 'Disposable DB only')
  await payload.create({collection: 'users', data: {role: 'admin', email: adminEmail, password}})
  const course = await payload.create({collection: 'courses', data: {title: 'Synthetic learner course', format: 'video', state: 'draft'}})
  const lesson = await payload.create({collection: 'lessons', data: {title: 'Synthetic lesson', course: course.id, position: 10, youtubeUrl: 'https://youtu.be/M7lc1UVf-VE'}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('No HTTP address')
  const base = 'http://127.0.0.1:' + addr.port + '/auth/google/'
  const send = (endpoint: string, body: string | URLSearchParams, cookie = '', reqOrigin = origin) => fetch(base + endpoint, {
    method: 'POST', redirect: 'manual', body, headers: {origin: reqOrigin, cookie,
      ...(typeof body === 'string' ? {'content-type': 'application/json'} : {})},
  })
  assert.equal((await send('attempt', '{}')).status, 404)
  const renderLogin = async () => renderToStaticMarkup(await LoginPage({searchParams: Promise.resolve({next: '/learn/22'})}))
  const offPage = await renderLogin()
  assert.doesNotMatch(offPage, /כניסה באמצעות Google/)
  assert.match(offPage, /כתובת אימייל/)
  assert.match(offPage, /<button\b[^>]*disabled=""[^>]*type="submit"|<button\b[^>]*type="submit"[^>]*disabled=""/)
  assert.match(offPage, /מכינים את הכניסה/)
  assert.match(offPage, /<noscript>/)
  assert.doesNotMatch(offPage, /action="\/api\/users\/login"/)
  // Flip only runtime allowlist for this process after verified loopback DB initialization.
  Object.assign(process.env, {GOOGLE_LEARNER_PILOT: '1', RENDER: 'true', PAYLOAD_RENDER_STAGING: '1',
    RENDER_EXTERNAL_HOSTNAME: 'tdspace.onrender.com', RENDER_SERVICE_ID: 'srv-dc3itaq9lscs73b26tl0', GOOGLE_CLIENT_ID: clientID,
    GOOGLE_PILOT_SESSION_GENERATION: initialGeneration, GOOGLE_PILOT_TESTERS: [email, adminEmail].join(',')})
  process.env.RENDER_EXTERNAL_HOSTNAME = 'course-hub-private-preview.onrender.com'
  assert.equal((await send('attempt', '{}')).status, 404, 'Legacy host must not enable Google')
  process.env.RENDER_EXTERNAL_HOSTNAME = 'tdspace.onrender.com'
  process.env.RENDER_SERVICE_ID = 'srv-other-service'
  assert.equal((await send('attempt', '{}')).status, 404, 'Exact hostname alone must not enable Google')
  delete process.env.RENDER_SERVICE_ID
  assert.equal((await send('attempt', '{}')).status, 404, 'Missing service ID must fail closed')
  process.env.RENDER_SERVICE_ID = 'srv-dc3itaq9lscs73b26tl0'
  assert.equal((await send('attempt', '{}', '', 'https://not-preview.example.invalid')).status, 403)
  const onPage = await renderLogin()
  assert.match(onPage, /כניסה באמצעות Google/)
  assert.match(onPage, /כתובת אימייל/)

  async function attempt(next: string, previous = '') {
    const res = await send('attempt', JSON.stringify({next}), previous)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('set-cookie') || '', /Secure; HttpOnly; SameSite=None/)
    return {browser: res.headers.getSetCookie()[0].split(';')[0], nonce: (await res.json()).nonce as string}
  }
  const callback = (browser: string, csrf = 'synthetic-csrf') => send('callback',
    new URLSearchParams({credential: 'mock-provider-credential', g_csrf_token: 'synthetic-csrf'}),
    `${browser}; g_csrf_token=${csrf}`)

  const target = `/learn/${course.id}/${lesson.id}`
  const first = await attempt(target)
  assert.ok(first.browser.startsWith(googleAttemptCookie + '='))
  nextClaims = {aud: clientID, sub: 'synthetic-google-learner', nonce: first.nonce, email, email_verified: true, hd: 'example.invalid'}
  assert.equal((await callback(first.browser, 'wrong')).status, 403)
  const firstLogin = await callback(first.browser)
  assert.equal(firstLogin.status, 303)
  assert.equal(firstLogin.headers.get('location'), origin + '/learn?notice=no_access')
  const firstCookie = firstLogin.headers.getSetCookie().find(x => x.startsWith(googleSessionCookie + '='))!.split(';')[0]
  const auth = (cookie: string) => payload.auth({headers: new Headers({cookie})})
  const learner = (await auth(firstCookie)).user
  assert.equal(learner?.role, 'learner')
  assert.notEqual(learner?.id, undefined)
  assert.match((await callback(first.browser)).headers.get('location') || '', /google_retry$/)
  await payload.create({collection: 'enrollments', data: {course: course.id, user: learner!.id}})
  const second = await attempt(target, firstCookie)
  nextClaims = {...nextClaims, nonce: second.nonce}
  const secondLogin = await callback(second.browser)
  assert.equal(secondLogin.headers.get('location'), origin + target)
  const secondCookie = secondLogin.headers.getSetCookie().find(x => x.startsWith(googleSessionCookie + '='))!.split(';')[0]
  assert.notEqual(firstCookie, secondCookie)
  assert.equal((await auth(firstCookie)).user, null)
  assert.equal((await auth(secondCookie)).user?.id, learner?.id)
  const native = await payload.login({collection: 'users', data: {email: adminEmail, password}})
  assert.equal((await auth(secondCookie + '; ' + payload.config.cookiePrefix + '-token=' + native.token)).user?.role, 'admin')
  assert.equal((await payload.find({collection: 'lessons', user: (await auth(secondCookie)).user!, overrideAccess: false})).docs[0]?.id, lesson.id)

  const collision = await attempt('/learn')
  nextClaims = {...nextClaims, sub: 'another-verified-google-subject', email: adminEmail, nonce: collision.nonce}
  assert.match((await callback(collision.browser)).headers.get('location') || '', /google_existing$/)
  const external = await attempt('/learn')
  nextClaims = {...nextClaims, sub: 'unexpected-tester', email: 'unknown@example.invalid', nonce: external.nonce}
  assert.match((await callback(external.browser)).headers.get('location') || '', /google_not_enabled$/)
  assert.equal((await payload.count({collection: 'users'})).totalDocs, 2)

  const draft = await attempt(target)
  await payload.update({collection: 'courses', id: course.id, data: {state: 'draft'}})
  const claimsFor = (nonce: string) => ({aud: clientID, sub: 'synthetic-google-learner', nonce, email, email_verified: true, hd: 'example.invalid'})
  nextClaims = claimsFor(draft.nonce)
  assert.equal((await callback(draft.browser)).headers.get('location'), origin + '/learn?notice=no_access')
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})

  const pendingOld = await attempt(target)
  process.env.GOOGLE_LEARNER_PILOT = '0'
  assert.equal((await auth(secondCookie)).user, null)
  process.env.GOOGLE_PILOT_SESSION_GENERATION = rotated
  process.env.GOOGLE_LEARNER_PILOT = '1'
  assert.equal((await auth(secondCookie)).user, null, 'Disabled session must not revive with new generation')
  nextClaims = claimsFor(pendingOld.nonce)
  assert.match((await callback(pendingOld.browser)).headers.get('location') || '', /google_retry$/)

  const expired = await attempt(target)
  const hash = (raw: string) => createHash('sha256').update(raw.split('=')[1]).digest('hex')
  await payload.db.pool.query("UPDATE google_learner_attempts SET expires_at=now()-interval '1 second' WHERE browser_hash=$1", [hash(expired.browser)])
  nextClaims = claimsFor(expired.nonce)
  assert.match((await callback(expired.browser)).headers.get('location') || '', /google_retry$/)
  const retry = await attempt(target)
  nextClaims = claimsFor(retry.nonce)
  const concurrent = await Promise.all([callback(retry.browser), callback(retry.browser)])
  assert.deepEqual(concurrent.map(r => r.headers.get('location')).sort(), [origin + target, origin + '/login?notice=google_retry'].sort())
  const retryLogin = concurrent.find(r => r.headers.get('location') === origin + target)!
  const sessionFrom = (res: Response) => res.headers.getSetCookie().find(x => x.startsWith(googleSessionCookie + '='))!.split(';')[0]
  const retryCookie = sessionFrom(retryLogin)
  assert.equal((await auth(retryCookie)).user?.id, learner?.id)

  process.env.GOOGLE_PILOT_TESTERS = adminEmail
  assert.equal((await auth(retryCookie)).user, null)
  process.env.GOOGLE_PILOT_SESSION_GENERATION = readmitted
  process.env.GOOGLE_PILOT_TESTERS = [email, adminEmail].join(',')
  assert.equal((await auth(retryCookie)).user, null, 'Readmitted tester must reauthenticate under new generation')
  const loginCurrent = async () => {
    const step = await attempt(target)
    nextClaims = claimsFor(step.nonce)
    return sessionFrom(await callback(step.browser))
  }
  const idleCookie = await loginCurrent()
  await payload.db.pool.query("UPDATE google_learner_sessions SET idle_until=now()+interval '2 seconds' WHERE session_hash=$1", [hash(idleCookie)])
  assert.equal((await auth(idleCookie)).user?.id, learner?.id)
  const refreshed = await payload.db.pool.query("SELECT (idle_until>now()+interval '25 minutes' AND idle_until <= expires_at) AS extended FROM google_learner_sessions WHERE session_hash=$1", [hash(idleCookie)])
  assert.equal(refreshed.rows[0]?.extended, true)
  await payload.db.pool.query("UPDATE google_learner_sessions SET idle_until=now()-interval '1 second' WHERE session_hash=$1", [hash(idleCookie)])
  assert.equal((await auth(idleCookie)).user, null)
  const hardExpiry = await loginCurrent()
  await payload.db.pool.query("UPDATE google_learner_sessions SET expires_at=now()-interval '1 second' WHERE session_hash=$1", [hash(hardExpiry)])
  assert.equal((await auth(hardExpiry)).user, null)

  const nativeCookieName = payload.config.cookiePrefix + '-token'
  const restNativeLogout = (cookie = '') => handleEndpoints({config, path: '/admin/api/users/logout', request: new Request(origin + '/api/users/logout', {
    method: 'POST', headers: {cookie, origin},
  })})
  const logoutCookie = await loginCurrent()
  // Real provider handler responses, with a minimal cookie-jar transition between them.
  // This previously rejected after a successful Google-only logout.
  const providers: string[] = []
  await logoutLearner(async path => {
    providers.push(path)
    if (path === '/auth/google/logout') {
      const result = await send('logout', '', logoutCookie)
      assert.equal(result.status, 204)
      assert.match(result.headers.getSetCookie()[0], /Max-Age=0/)
      assert.equal((await auth(logoutCookie)).user, null)
      return result
    }
    const noNativeSession = await restNativeLogout()
    assert.equal(noNativeSession.status, 400)
    assert.deepEqual((await noNativeSession.clone().json()).errors, [{message: 'No User'}])
    return noNativeSession
  })
  assert.deepEqual(providers, ['/auth/google/logout', '/api/users/logout'])

  // A live native session still gets revoked, including when a Google cookie coexists.
  const nativeBrowserSession = await payload.login({collection: 'users', data: {email: adminEmail, password}})
  const nativeCookie = nativeCookieName + '=' + nativeBrowserSession.token
  const bothGoogleCookie = await loginCurrent()
  await logoutLearner(async path => {
    if (path === '/auth/google/logout') return send('logout', '', bothGoogleCookie + '; ' + nativeCookie)
    const result = await restNativeLogout(nativeCookie)
    assert.equal(result.status, 200)
    assert.match(result.headers.getSetCookie()[0], /payload-token=/)
    return result
  })
  assert.equal((await auth(bothGoogleCookie)).user, null)
  assert.equal((await auth(nativeCookie)).user, null)

  // Disabling the Google pilot must not block native-only demo logout.
  process.env.GOOGLE_LEARNER_PILOT = '0'
  const nativeOnly = await payload.login({collection: 'users', data: {email: adminEmail, password}})
  const nativeOnlyCookie = nativeCookieName + '=' + nativeOnly.token
  await logoutLearner(async path => path === '/auth/google/logout'
    ? send('logout', '', nativeOnlyCookie)
    : restNativeLogout(nativeOnlyCookie))
  assert.equal((await auth(nativeOnlyCookie)).user, null)
  process.env.GOOGLE_LEARNER_PILOT = '1'

  // Misleading errors still block redirect, and a genuine Google failure does not
  // masquerade as success or conceal that the first cookie was not revoked.
  for (const response of [
    Response.json({errors: [{message: 'Unexpected error'}]}, {status: 400}),
    Response.json({errors: [{message: 'No User'}, {message: 'Other error'}]}, {status: 400}),
    new Response(null, {status: 500}),
  ]) {
    await assert.rejects(logoutLearner(async path => path === '/auth/google/logout'
      ? new Response(null, {status: 204}) : response), /Native logout failed/)
  }
  await assert.rejects(logoutLearner(async () => new Response(null, {status: 503})), /Google logout failed/)
  for (const event of ['callback_invalid', 'callback_retry', 'login_no_access', 'login_ok', 'identity_conflict', 'tester_denied', 'logout_ok']) {
    assert.ok(outcomes.includes(event as GoogleAuditOutcome), event)
  }
  assert.doesNotMatch(JSON.stringify(outcomes), /example|cookie|fixture|token|nonce/)
  console.log('PASS callback over HTTP, OAuth mock, real Payload/Postgres policy, native admin precedence, rotation and revocation')
} finally {
  await new Promise(resolve => server.close(resolve))
  const pool = payload.db.pool
  await payload.destroy()
  await pool.end()
}
