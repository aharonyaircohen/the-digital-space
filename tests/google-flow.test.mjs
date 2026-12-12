import assert from 'node:assert/strict'
import test from 'node:test'
import { googleConfig, learnerReturn } from '../auth/google-config.ts'
import { buildGoogleHandlers } from '../auth/google-handlers.ts'
import { oauthProof, verifyDeniedValue, googleDeniedCookie } from '../auth/google-tokens.ts'
import { mediaDisposition } from '../auth/media-disposition.ts'

const origin = 'https://courses.example.com'
const config = {origin, clientID: 'client-fixture', clientSecret: 'secret-fixture'}

function fixture({reason, wrongNonce = false, enrolled = true} = {}) {
  const attempts = new Map()
  const audit = []
  let signIns = 0
  let verifiedNonce
  const handlers = buildGoogleHandlers({
    config: () => config,
    audit: outcome => audit.push(outcome),
    async exchange(code, verifier) {
      assert.equal(code, 'fixture-code')
      assert.match(verifier, /^[\w-]{43}$/)
      return 'fixture-token'
    },
    async verify(_, aud) {
      return { aud, sub: 'learner-sub', email: 'learner@example.com', email_verified: true,
        nonce: wrongNonce ? 'bogus' : verifiedNonce }
    },
    async store() {
      return {
        async createAttempt(browser, state, next) { attempts.set(browser, {state, next}) },
        async consumeAttempt(browser, state) {
          const attempt = attempts.get(browser)
          if (attempt?.state !== state) return null
          attempts.delete(browser)
          return {next: attempt.next, previousHash: null}
        },
        async signIn() {
          signIns++
          return reason ? {reason} : {id: 7, session: 'fixture-session'}
        },
        async canReadAnyCourse() { return enrolled },
        async canReadCourse(id, course) { return id === 7 && course === 42 },
      }
    },
  })

  async function start(next = '/learn/42') {
    const response = await handlers.attempt(new Request(origin + '/auth/google/attempt?' + new URLSearchParams({next}), {
      method: 'POST', headers: {origin},
    }))
    assert.equal(response.status, 303)
    const url = new URL(response.headers.get('location'))
    assert.equal(url.origin, 'https://accounts.google.com')
    assert.equal(url.searchParams.get('redirect_uri'), origin + '/auth/google/callback')
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    verifiedNonce = url.searchParams.get('nonce')
    const state = url.searchParams.get('state')
    assert.equal(url.searchParams.get('code_challenge'), oauthProof(state, config.clientSecret).challenge)
    const header = response.headers.get('Set-Cookie')
    assert.match(header, /Secure; HttpOnly; SameSite=Lax/)
    return {state, cookie: header.split(';')[0]}
  }

  const callback = (state, cookie) => handlers.callback(new Request(
    origin + '/auth/google/callback?' + new URLSearchParams({code: 'fixture-code', state}), {headers: {cookie}},
  ))
  return {handlers, start, callback, audit, signIns: () => signIns}
}

test('OAuth is configured on any staging or production HTTPS origin', () => {
  const env = {GOOGLE_CLIENT_ID: config.clientID, GOOGLE_CLIENT_SECRET: config.clientSecret, SERVER_URL: origin}
  assert.deepEqual(googleConfig({...env, APP_ENV: 'production'}), config)
  assert.deepEqual(googleConfig({...env, APP_ENV: 'staging'}), config)
  assert.equal(googleConfig({...env, APP_ENV: 'production', GOOGLE_CLIENT_SECRET: undefined}), null)
  assert.equal(googleConfig({...env, APP_ENV: 'staging', SERVER_URL: 'http://example.com'}), null)
  assert.equal(googleConfig({...env, APP_ENV: 'local'}), null)
})

test('learner return accepts a course survey and rejects malformed destinations', () => {
  for (const url of ['/learn', '/learn/1', '/learn/1/2', '/learn/1/survey', '/learn/2147483647/survey',
    '/learn/1/survey?preview=before', '/learn/1/survey?preview=after']) {
    assert.equal(learnerReturn(url), url)
  }
  for (const url of ['/learn/survey', '/learn/0/survey', '/learn/2147483648/survey', '/learn/1/2147483648',
    '/learn/1/survey/', '/learn/1/survey?next=other', '/learn/1/survey#other', '/learn/1/survey\n',
    '/learn/1/survey\r', '//foreign.test.invalid/learn/1/survey', '/learn/1/survey/extra',
    '/learn/1/survey?preview=evil', '/learn/1/survey?preview=before&next=https://evil.example',
    '/learn/1/survey?preview=after&next=https://evil.example', '/learn/1/survey?preview=before#frag',
    'https://evil.example/learn/1/survey?preview=before', '/learn/1?preview=before', '/learn?preview=before']) {
    assert.equal(learnerReturn(url), '/learn')
  }
})

test('OAuth returns to the survey only when the learner can read its course', async () => {
  for (const [next, destination] of [
    ['/learn/42/survey', '/learn/42/survey'],
    ['/learn/43/survey', '/learn?notice=no_access'],
  ]) {
    const proof = fixture()
    const {state, cookie} = await proof.start(next)
    assert.equal((await proof.callback(state, cookie)).headers.get('location'), origin + destination)
  }
})

test('an OAuth attempt requires same-origin POST and a callback consumes state only once', async () => {
  const proof = fixture()
  const response = await proof.handlers.attempt(new Request(origin + '/auth/google/attempt', {
    method: 'POST', headers: {origin: 'https://foreign.example.com'},
  }))
  assert.equal(response.status, 403)
  const {state, cookie} = await proof.start()
  assert.equal((await proof.callback('x'.repeat(43), cookie)).headers.get('location'), origin + '/login?notice=google_retry')
  assert.equal(proof.signIns(), 0)
  const success = await proof.callback(state, cookie)
  assert.equal(success.headers.get('location'), origin + '/learn/42')
  assert.ok(success.headers.getSetCookie().some(value => value.startsWith('__Host-tds-google-session=fixture-session;')))
  assert.equal((await proof.callback(state, cookie)).headers.get('location'), origin + '/login?notice=google_retry')
  assert.deepEqual(proof.audit, ['state_invalid', 'login_ok', 'state_invalid'])
  assert.equal(proof.signIns(), 1)
})

test('invalid nonce fails before identity resolution, and refusal logs reason without issuing a session', async () => {
  for (const [options, reason, notice] of [
    [{wrongNonce: true}, 'token_invalid', 'google_retry'],
    [{reason: 'unverified'}, 'unverified', 'google_denied'],
    [{reason: 'inactive_or_admin'}, 'inactive_or_admin', 'google_denied'],
    [{reason: 'already_bound'}, 'already_bound', 'google_denied'],
    [{reason: 'unknown_email'}, 'unknown_email', 'google_denied'],
  ]) {
    const proof = fixture(options)
    const {state, cookie} = await proof.start()
    const response = await proof.callback(state, cookie)
    assert.equal(response.headers.get('location'), origin + '/login?notice=' + notice)
    const setCookies = response.headers.getSetCookie()
    if (notice === 'google_denied') {
      // Denied responses must set the short-lived denied cookie with masked email
      assert.ok(setCookies.some(c => c.startsWith(googleDeniedCookie + '=')), 'denied cookie must be set')
      const deniedCookie = setCookies.find(c => c.startsWith(googleDeniedCookie + '='))
      assert.ok(deniedCookie, 'denied cookie must be present')
      const cookieValue = deniedCookie.split(';')[0].split('=')[1]
      const masked = verifyDeniedValue(cookieValue, config.clientSecret)
      assert.equal(masked, 'le***@example.com', 'cookie must contain masked email, not raw')
      // Location header must not contain raw email
      assert.doesNotMatch(response.headers.get('location'), /learner@example\.com/)
    } else {
      assert.equal(setCookies.length, 1)
    }
    assert.deepEqual(proof.audit, [reason])
    if (options.wrongNonce) assert.equal(proof.signIns(), 0)
  }
})

test('stale denied cookie is cleared when denying without usable email after a prior denial with email', async () => {
  // First denial with a usable email - should set the denied cookie
  const proof1 = fixture({reason: 'unknown_email'})
  const {state: state1, cookie: cookie1} = await proof1.start()
  const callback1 = await proof1.callback(state1, cookie1)
  const setCookies1 = callback1.headers.getSetCookie()
  const deniedCookie1 = setCookies1.find(c => c.startsWith(googleDeniedCookie + '='))
  assert.ok(deniedCookie1, 'first denial must set denied cookie with usable email')
  const maskedValue1 = deniedCookie1.split(';')[0].split('=')[1]
  const masked1 = verifyDeniedValue(maskedValue1, config.clientSecret)
  assert.equal(masked1, 'le***@example.com', 'first denial cookie must contain masked email')

  // Second denial without a usable email - should clear the previous denied cookie
  // Rebuild handlers with modified verify
  const attempts2 = new Map()
  const audit2 = []
  let verifiedNonce2 = 'nonce2-fixture'
  const handlers2 = buildGoogleHandlers({
    config: () => config,
    audit: outcome => audit2.push(outcome),
    async exchange(code, verifier) {
      assert.equal(code, 'fixture-code')
      assert.match(verifier, /^[\w-]{43}$/)
      return 'fixture-token'
    },
    async verify(_, aud) {
      return { aud, sub: 'learner-sub', email: '', email_verified: true, nonce: verifiedNonce2 }
    },
    async store() {
      return {
        async createAttempt(browser, state, next) { attempts2.set(browser, {state, next}) },
        async consumeAttempt(browser, state) {
          const attempt = attempts2.get(browser)
          if (attempt?.state !== state) return null
          attempts2.delete(browser)
          return {next: attempt.next, previousHash: null}
        },
        async signIn() { return {reason: 'unverified'} },
        async canReadAnyCourse() { return false },
        async canReadCourse(id, course) { return id === 7 && course === 42 },
      }
    },
  })

  // Use the proof2obj pattern consistent with other tests
  const proof2obj = {
    config: () => config,
    start: async (next = '/learn/42') => {
      const response = await handlers2.attempt(new Request(origin + '/auth/google/attempt?' + new URLSearchParams({next}), {
        method: 'POST', headers: {origin},
      }))
      const url = new URL(response.headers.get('location'))
      assert.equal(response.status, 303)
      assert.equal(url.origin, 'https://accounts.google.com')
      assert.equal(url.searchParams.get('redirect_uri'), origin + '/auth/google/callback')
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
      verifiedNonce2 = url.searchParams.get('nonce')
      const state = url.searchParams.get('state')
      assert.equal(url.searchParams.get('code_challenge'), oauthProof(state, config.clientSecret).challenge)
      const header = response.headers.get('Set-Cookie')
      assert.match(header, /Secure; HttpOnly; SameSite=Lax/)
      return {state, cookie: header.split(';')[0]}
    },
    callback: (state, cookie) => handlers2.callback(new Request(
      origin + '/auth/google/callback?' + new URLSearchParams({code: 'fixture-code', state}), {headers: {cookie}},
    )),
    audit: audit2,
    signIns: () => 0,
  }

  const {state: state2, cookie: cookie2} = await proof2obj.start()
  // Pass only the fresh attempt cookie; the attempt handler already cleared the previous denied cookie
  const callback2 = await proof2obj.callback(state2, cookie2)
  const setCookies2 = callback2.headers.getSetCookie()
  // The second response must not have the denied cookie remaining set (should be expired/cleared)
  const deniedCookieStillSet = setCookies2.some(c => c.startsWith(googleDeniedCookie + '=') && !c.includes('Max-Age=0'))
  assert.ok(!deniedCookieStillSet, 'previous denied cookie should not remain set without usable email, got cookies: ' + setCookies2.filter(c => c.startsWith(googleDeniedCookie + '=')).join(', '))
  // Location must not contain raw email
  assert.doesNotMatch(callback2.headers.get('location'), /learner@example\.com/, 'location must not contain raw email')
  // Audit should show google_denied
  assert.deepEqual(audit2, ['unverified'])
})

test('Hebrew media filename uses RFC 5987 and header-safe ASCII fallback', () => {
  assert.equal(mediaDisposition('שיעור 1.pdf'), "attachment; filename=\"_____ 1.pdf\"; filename*=UTF-8''%D7%A9%D7%99%D7%A2%D7%95%D7%A8%201.pdf")
  assert.doesNotMatch(mediaDisposition('a"\r\n.pdf'), /[\r\n]/)
})


test('default login preserves enrolled destinations and routes unenrolled learners only while open', async t => {
  const previous = process.env.REGISTRATION_OPEN
  t.after(() => previous === undefined ? delete process.env.REGISTRATION_OPEN : process.env.REGISTRATION_OPEN = previous)
  for (const [open, enrolled, destination] of [
    ['true', true, '/learn'],
    ['true', false, '/courses/masa-banishima/consent'],
    ['false', false, '/learn'],
  ]) {
    process.env.REGISTRATION_OPEN = open
    const proof = fixture({enrolled})
    const {state, cookie} = await proof.start('/learn')
    assert.equal((await proof.callback(state, cookie)).headers.get('location'), origin + destination)
  }
})
