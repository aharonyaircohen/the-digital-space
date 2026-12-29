'use strict'

// KOD-134c shared staging-only Google registration lifecycle over the existing
// HTTP app. The gate and the thin runner use this one implementation; nothing
// here touches a course, coupon, consent form, payment, email or Render job.
//
// It drives the real attempt/callback endpoints with the bounded mock code,
// keeps cookies/state in memory, authenticates exact run-owned users and reads
// only their admin-owned rows through existing Payload collection endpoints.
// Output is counts/status/booleans plus masked addresses: never a raw response,
// body, token, cookie or credential.

const registration = require('./google-registration.cjs')

const STAGING_ORIGIN = registration.QA_ORIGIN
const SERVICE_ID = registration.SERVICE_ID
const PROTECTED_USER = registration.PROTECTED_USER
const ATTEMPT_COOKIE = '__Host-tds-google-attempt'
const SESSION_COOKIE = '__Host-tds-google-session'
const AUTHORIZE_ORIGIN = 'https://accounts.google.com'
const AUTHORIZE_PATH = '/o/oauth2/v2/auth'
const OPAQUE = /^[\w-]{43}$/
const MAX_BODY_BYTES = 65536
const DEFAULT_TIMEOUT_MS = 15000
// This existing return target short-circuits course-access lookups in the real
// callback. It is checked as a Location only and is never fetched by this gate.
const REGISTRATION_RETURN = '/courses/masa-banishima/consent'

// Fixed route/method allowlist. Every URL the lifecycle can build is checked
// here before transport; course, coupon, consent-submit, payment, mail, admin
// write and Render paths can never pass.
function requestAllowed(method, url) {
  if (!(url instanceof URL)) return false
  if (url.origin !== STAGING_ORIGIN || url.username || url.password) return false
  if (method === 'GET') {
    const p = url.pathname
    if (p === '/auth/google/callback') {
      return [...url.searchParams.keys()].every(k => k === 'state' || k === 'code')
        && [...url.searchParams.keys()].length === 2
    }
    if (p === '/api/users/me') return [...url.searchParams.keys()].every(k => k === 'depth')
    if (p === '/api/users') return exactFilter(url, 'id') || exactFilter(url, 'email')
    if (p === '/api/enrollments' || p === '/api/coupon-redemptions' || p === '/api/payments' || p === '/api/email-sends') {
      return exactFilter(url, 'user')
    }
    if (p === '/api/course-consents') return exactFilter(url, 'email')
    return false
  }
  if (method === 'POST') {
    if (url.pathname === '/auth/google/attempt') {
      return [...url.searchParams.keys()].every(k => k === 'next') && url.searchParams.get('next') === REGISTRATION_RETURN
    }
    return url.pathname === '/api/users/login'
  }
  return false
}

// Only where[<field>][equals], depth, limit and select are accepted; no course
// filter, relationship population, pagination or arbitrary query can be added.
function exactFilter(url, field) {
  const allowed = new Set([`where[${field}][equals]`, 'depth', 'limit', ...[...url.searchParams.keys()].filter(k => k.startsWith('select['))])
  let equals = 0
  for (const [key, value] of url.searchParams.entries()) {
    if (!allowed.has(key)) return false
    if (key === `where[${field}][equals]`) {
      equals++
      if (!value) return false
    }
    if (key === 'depth' && value !== '0') return false
    if (key === 'limit' && value !== '1' && value !== '2') return false
    if (key.startsWith('select[') && value !== 'true') return false
  }
  return equals === 1
}

function checkOrigin(value) {
  let url
  try { url = new URL(String(value || '')) } catch { return {ok: false, reason: 'origin-invalid'} }
  if (url.origin !== STAGING_ORIGIN || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return {ok: false, reason: 'origin-not-staging'}
  }
  return {ok: true, origin: url.origin}
}

// Operator-supplied proof markers only. The helper never invents or computes
// them, and it never connects to a database.
function databaseHostsDistinct(env) {
  const staging = String(env.QA_VERIFIED_STAGING_DB_HOST || '').trim().toLowerCase()
  const production = String(env.QA_PRODUCTION_DB_HOST || '').trim().toLowerCase()
  return Boolean(staging && production && staging !== production)
}

function prerequisites(env = process.env) {
  const missing = []
  if (env.APP_ENV !== 'staging') missing.push('app-env')
  if (env.QA_GOOGLE_MOCK_ENABLED !== 'true') missing.push('mock-flag')
  if (env.RENDER_SERVICE_ID !== SERVICE_ID) missing.push('service-id')
  if (!registration.isRunID(env.QA_GOOGLE_RUN_ID || '')) missing.push('run-id')
  if (!databaseHostsDistinct(env)) missing.push('db-host-proof')
  if (!env.TEST_USER_EMAIL || !env.TEST_USER_PASSWORD) missing.push('admin-credentials')
  return missing
}

function createTransport({fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = MAX_BODY_BYTES} = {}) {
  return async function transport({url, method, headers = {}, body}) {
    const target = new URL(url)
    if (!requestAllowed(method, target)) throw new Error('request not allowed')
    const response = await fetchImpl(target, {
      method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('response too large')
    return {
      status: response.status, body: text,
      headers: response.headers, setCookies: typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [],
    }
  }
}

function header(response, name) {
  if (response.headers && typeof response.headers.get === 'function') return response.headers.get(name)
  const key = Object.keys(response.headers || {}).find(k => k.toLowerCase() === name.toLowerCase())
  return key ? response.headers[key] : null
}

function cookieValue(setCookies, name) {
  const values = []
  for (const raw of setCookies || []) {
    const pair = String(raw).split(';')[0]
    const eq = pair.indexOf('=')
    if (eq > 0 && pair.slice(0, eq).trim() === name) values.push(pair.slice(eq + 1).trim())
  }
  return values.length === 1 ? values[0] : null
}

function identityEmail(runID, entry) {
  return registration.syntheticEmail(runID, entry)
}

async function call(transport, {method, url, headers, body}) {
  const target = new URL(url)
  if (!requestAllowed(method, target)) return {ok: false, reason: 'request-not-allowed'}
  let response
  try { response = await transport({url: target.toString(), method, headers, body}) } catch {
    return {ok: false, reason: 'transport-failed'}
  }
  if (!response || !Number.isInteger(response.status) || typeof response.body !== 'string') {
    return {ok: false, reason: 'transport-failed'}
  }
  if (Buffer.byteLength(response.body, 'utf8') > MAX_BODY_BYTES) return {ok: false, reason: 'response-too-large'}
  return {ok: true, response}
}

function jsonBody(response) {
  try { return JSON.parse(response.body) } catch { return null }
}

// A collection read must be a complete, unpaginated, bounded response.
function collectionResult(response, {expectDocs}) {
  if (response.status !== 200) return {ok: false, reason: 'admin-read-failed'}
  const data = jsonBody(response)
  if (!data || !Array.isArray(data.docs)) return {ok: false, reason: 'response-malformed'}
  const total = data.totalDocs
  if (!Number.isSafeInteger(total) || total !== data.docs.length || !Number.isSafeInteger(data.limit) || total > data.limit) {
    return {ok: false, reason: 'response-malformed'}
  }
  if (data.page !== 1 || data.totalPages !== 1 || data.pagingCounter !== 1
    || data.hasNextPage !== false || data.nextPage !== null
    || data.hasPrevPage !== false || data.prevPage !== null) {
    return {ok: false, reason: 'response-paginated'}
  }
  if (total !== expectDocs) return {ok: false, reason: expectDocs === 0 ? 'state-nonzero' : 'identity-count-invalid'}
  return {ok: true, docs: data.docs, totalDocs: total}
}

async function signIn(transport, {origin, runID, entry, cookie}) {
  const attempt = await call(transport, {
    method: 'POST', url: origin + '/auth/google/attempt?' + new URLSearchParams({next: REGISTRATION_RETURN}),
    headers: {Origin: origin, ...(cookie ? {Cookie: cookie} : {})},
  })
  if (!attempt.ok) return attempt
  if (attempt.response.status !== 303) return {ok: false, reason: 'attempt-failed'}
  const authorize = header(attempt.response, 'location')
  let authorizeURL
  try { authorizeURL = new URL(String(authorize || '')) } catch { return {ok: false, reason: 'attempt-failed'} }
  if (authorizeURL.origin !== AUTHORIZE_ORIGIN || authorizeURL.pathname !== AUTHORIZE_PATH) return {ok: false, reason: 'attempt-failed'}
  if (authorizeURL.searchParams.get('redirect_uri') !== origin + '/auth/google/callback') return {ok: false, reason: 'attempt-failed'}
  const state = authorizeURL.searchParams.get('state')
  if (!state || !OPAQUE.test(state)) return {ok: false, reason: 'attempt-failed'}
  const attemptCookie = cookieValue(attempt.response.setCookies, ATTEMPT_COOKIE)
  if (!attemptCookie || !OPAQUE.test(attemptCookie)) return {ok: false, reason: 'attempt-failed'}

  const callback = await call(transport, {
    method: 'GET', url: origin + '/auth/google/callback?' + new URLSearchParams({
      state, code: registration.mockCode(runID, entry, state),
    }),
    headers: {Cookie: `${ATTEMPT_COOKIE}=${attemptCookie}`},
  })
  if (!callback.ok) return callback
  // Never follow the redirect; only the exact allowed return path is accepted.
  if (callback.response.status !== 303) return {ok: false, reason: 'callback-failed'}
  if (header(callback.response, 'location') !== origin + REGISTRATION_RETURN) return {ok: false, reason: 'callback-failed'}
  const session = cookieValue(callback.response.setCookies, SESSION_COOKIE)
  if (!session || !OPAQUE.test(session)) return {ok: false, reason: 'callback-failed'}
  return {ok: true, session}
}

async function sessionUser(transport, {origin, session, email}) {
  const me = await call(transport, {
    method: 'GET', url: origin + '/api/users/me?depth=0',
    headers: {Cookie: `${SESSION_COOKIE}=${session}`},
  })
  if (!me.ok) return me
  if (me.response.status !== 200) return {ok: false, reason: 'session-invalid'}
  const data = jsonBody(me.response)
  const user = data && data.user
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) return {ok: false, reason: 'session-invalid'}
  if (user.id === PROTECTED_USER) return {ok: false, reason: 'protected-user'}
  if (String(user.email || '').toLowerCase() !== email || user.role !== 'learner' || user.disabled !== false) {
    return {ok: false, reason: 'identity-mismatch'}
  }
  return {ok: true, user: {id: user.id, role: user.role, disabled: user.disabled}}
}

async function adminLogin(transport, {origin, email, password}) {
  const login = await call(transport, {
    method: 'POST', url: origin + '/api/users/login',
    headers: {Origin: origin, 'Content-Type': 'application/json'},
    body: JSON.stringify({email, password}),
  })
  if (!login.ok) return login
  if (login.response.status !== 200) return {ok: false, reason: 'admin-auth-failed'}
  const data = jsonBody(login.response)
  if (!data || typeof data.token !== 'string' || !data.token) return {ok: false, reason: 'admin-auth-failed'}
  if (!data.user || data.user.role !== 'admin' || data.user.disabled === true) return {ok: false, reason: 'admin-auth-failed'}
  return {ok: true, token: data.token}
}

function authHeaders(token) {
  return {Authorization: 'JWT ' + token}
}

async function exactUser(transport, {origin, token, id, email}) {
  const read = await call(transport, {
    method: 'GET',
    url: origin + '/api/users?' + new URLSearchParams({
      'where[id][equals]': String(id), depth: '0', limit: '2',
      'select[id]': 'true', 'select[email]': 'true', 'select[role]': 'true', 'select[disabled]': 'true',
    }),
    headers: authHeaders(token),
  })
  if (!read.ok) return read
  const result = collectionResult(read.response, {expectDocs: 1})
  if (!result.ok) return result
  const row = result.docs[0]
  if (!row || row.id !== id || String(row.email || '').toLowerCase() !== email) return {ok: false, reason: 'identity-mismatch'}
  if (row.id === PROTECTED_USER) return {ok: false, reason: 'protected-user'}
  if (row.role !== 'learner' || row.disabled !== false) return {ok: false, reason: 'role-invalid'}
  return {ok: true}
}

async function emailCollision(transport, {origin, token, email}) {
  const read = await call(transport, {
    method: 'GET',
    url: origin + '/api/users?' + new URLSearchParams({
      'where[email][equals]': email, depth: '0', limit: '2', 'select[id]': 'true', 'select[email]': 'true',
    }),
    headers: authHeaders(token),
  })
  if (!read.ok) return read
  const result = collectionResult(read.response, {expectDocs: 0})
  if (!result.ok) return result.reason === 'state-nonzero' ? {ok: false, reason: 'identity-collision'} : result
  return {ok: true}
}

const STATE_COLLECTIONS = [
  ['enrollments', 'user'],
  ['course-consents', 'email'],
  ['coupon-redemptions', 'user'],
  ['payments', 'user'],
  ['email-sends', 'user'],
]

// Every run-owned collection row must be absent: no course is filtered or
// touched, and a nonzero row is a refusal, never a warning.
async function stateCounts(transport, {origin, token, id, email}) {
  const counts = {}
  for (const [collection, field] of STATE_COLLECTIONS) {
    const value = field === 'email' ? email : String(id)
    const read = await call(transport, {
      method: 'GET',
      url: origin + `/api/${collection}?` + new URLSearchParams({
        [`where[${field}][equals]`]: value, depth: '0', limit: '2', 'select[id]': 'true',
      }),
      headers: authHeaders(token),
    })
    if (!read.ok) return read
    const result = collectionResult(read.response, {expectDocs: 0})
    if (!result.ok) return result
    counts[collection === 'email-sends' ? 'sends' : collection === 'course-consents' ? 'consents'
      : collection === 'coupon-redemptions' ? 'redemptions' : collection] = result.totalDocs
  }
  return {ok: true, counts}
}

async function learnerEnrollmentDeny(transport, {origin, session, id}) {
  const read = await call(transport, {
    method: 'GET',
    url: origin + '/api/enrollments?' + new URLSearchParams({
      'where[user][equals]': String(id), depth: '0', limit: '1',
    }),
    headers: {Cookie: `${SESSION_COOKIE}=${session}`},
  })
  if (!read.ok) return read
  // The expected access-control deny is exactly 403; 200/401/other is a failure.
  if (read.response.status !== 403) return {ok: false, reason: 'deny-not-403'}
  return {ok: true}
}

function entries() {
  return [...registration.ENTRIES]
}

async function runRegistrationHttp({env = process.env, origin, runID, transport} = {}) {
  const originCheck = checkOrigin(origin)
  if (!originCheck.ok) return originCheck
  const missing = prerequisites({...env, QA_GOOGLE_RUN_ID: runID || env.QA_GOOGLE_RUN_ID})
  if (missing.length) return {ok: false, reason: 'qa-prerequisites-missing', missing}
  if (!registration.isRunID(runID)) return {ok: false, reason: 'run-id-invalid'}
  if (typeof transport !== 'function') return {ok: false, reason: 'transport-required'}

  const base = originCheck.origin
  const login = await adminLogin(transport, {origin: base, email: env.TEST_USER_EMAIL, password: env.TEST_USER_PASSWORD})
  if (!login.ok) return login
  const token = login.token

  const identities = entries().map(entry => ({entry, email: identityEmail(runID, entry)}))
  for (const identity of identities) {
    const collision = await emailCollision(transport, {origin: base, token, email: identity.email})
    if (!collision.ok) return collision
  }

  // Provision both fixed identities through the real attempt/callback/session.
  for (const identity of identities) {
    const signed = await signIn(transport, {origin: base, runID, entry: identity.entry})
    if (!signed.ok) return signed
    const user = await sessionUser(transport, {origin: base, session: signed.session, email: identity.email})
    if (!user.ok) return user
    identity.id = user.user.id
    identity.session = signed.session
  }
  if (identities[0].id === identities[1].id) return {ok: false, reason: 'duplicate-user'}

  const readIdentity = async identity => {
    const exact = await exactUser(transport, {origin: base, token, id: identity.id, email: identity.email})
    if (!exact.ok) return exact
    const state = await stateCounts(transport, {origin: base, token, id: identity.id, email: identity.email})
    if (!state.ok) return state
    return {ok: true, counts: state.counts}
  }
  for (const identity of identities) {
    const read = await readIdentity(identity)
    if (!read.ok) return read
  }

  // The learner cannot read the enrollments collection; this deny is required
  // and is asserted without probing any course.
  const deny = await learnerEnrollmentDeny(transport, {origin: base, session: identities[1].session, id: identities[1].id})
  if (!deny.ok) return deny

  // Repeat a learner provisioned earlier in this run: fresh attempt, same mock
  // subject, same ID and no duplicate user.
  const repeated = identities[1]
  const repeatSignIn = await signIn(transport, {origin: base, runID, entry: repeated.entry})
  if (!repeatSignIn.ok) return repeatSignIn
  const repeatUser = await sessionUser(transport, {origin: base, session: repeatSignIn.session, email: repeated.email})
  if (!repeatUser.ok) return repeatUser
  if (repeatUser.user.id !== repeated.id) return {ok: false, reason: 'duplicate-user'}

  let users = 0
  const totals = {enrollments: 0, consents: 0, redemptions: 0, payments: 0, sends: 0}
  for (const identity of identities) {
    const exact = await exactUser(transport, {origin: base, token, id: identity.id, email: identity.email})
    if (!exact.ok) return exact
    const state = await stateCounts(transport, {origin: base, token, id: identity.id, email: identity.email})
    if (!state.ok) return state
    users++
    for (const key of Object.keys(totals)) totals[key] += state.counts[key]
  }

  return {
    ok: true, reason: null,
    entries: identities.length,
    identities: identities.map(identity => ({id: identity.id, email: registration.maskEmail(identity.email)})),
    repeat: {sameId: true, additionalUsers: 0},
    deny: {enrollments: 403},
    counts: {users, ...totals},
  }
}

module.exports = {
  STAGING_ORIGIN, SERVICE_ID, ATTEMPT_COOKIE, SESSION_COOKIE, MAX_BODY_BYTES, DEFAULT_TIMEOUT_MS,
  requestAllowed, checkOrigin, databaseHostsDistinct, prerequisites, createTransport,
  runRegistrationHttp,
  // Shared read-only assertions for the focused enrollment journey.
  call, collectionResult, adminLogin, exactUser, sessionUser,
}
