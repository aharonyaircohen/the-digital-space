'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const baseline = require('./visual-baseline.cjs')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const STAGING = baseline.STAGING_ORIGIN
const EMAIL = 'synthetic-learner@example.invalid'

function makeResponse({ status = 200, body = null, jsonThrows = false, headers = {} } = {}) {
  return {
    status() { return status },
    headers() { return headers },
    async json() {
      if (jsonThrows) throw new Error('boom')
      return body
    },
  }
}

function makeRequestContext({ getResponder }) {
  return {
    async get(url, options) {
      return getResponder(url, options)
    },
  }
}

function makePage({ postResponse, finalUrl = STAGING + '/learn', gotoStatus = 200 }) {
  const emailInput = { async fill() {} }
  const passwordInput = { async fill() {} }
  const submit = { async click() {} }
  const form = {
    count: async () => 1,
    locator(selector) {
      if (selector.includes('email')) return emailInput
      if (selector.includes('password')) return passwordInput
      if (selector === 'button[type=submit]') return submit
      throw new Error('unexpected selector ' + selector)
    },
  }
  return {
    async waitForLoadState() {},
    locator(selector) {
      if (selector.startsWith('form:has(')) return form
      throw new Error('unexpected locator ' + selector)
    },
    async waitForResponse() { return postResponse },
    async goto() {
      return { status() { return gotoStatus } }
    },
    url() { return finalUrl },
  }
}

function makeCtx({ cookies = [{ name: 'payload-token', value: 'token' }] } = {}) {
  return {
    async cookies() { return cookies },
  }
}

test('evaluateLoginIdentity: omitted expected learner id fails closed (no default)', () => {
  const result = baseline.evaluateLoginIdentity({ user: { id: 2, email: EMAIL, role: 'learner' } }, EMAIL, STAGING)
  assert.equal(result.ok, false)
  assert.equal(result.reasonCode, 'identity-id')
  assert.equal(result.idMatch, null)
})

test('evaluateLoginIdentity: an explicitly supplied learner id 2 still validates', () => {
  const result = baseline.evaluateLoginIdentity({ user: { id: 2, email: EMAIL, role: 'learner' } }, EMAIL, STAGING, 2)
  assert.equal(result.ok, true)
  assert.equal(result.idMatch, true)
  assert.equal(result.emailMatch, true)
  assert.equal(result.roleLearner, true)
})

test('evaluateLoginIdentity: explicit dedicated policy accepts staging learner id 6', () => {
  const result = baseline.evaluateLoginIdentity({ user: { id: 6, email: EMAIL, role: 'learner' } }, EMAIL, STAGING, 6)
  assert.equal(result.ok, true)
  assert.equal(result.idMatch, true)
})

test('evaluateLoginIdentity: explicit dedicated policy rejects wrong id', () => {
  const result = baseline.evaluateLoginIdentity({ user: { id: 2, email: EMAIL, role: 'learner' } }, EMAIL, STAGING, 6)
  assert.equal(result.ok, false)
  assert.equal(result.idMatch, false)
  assert.equal(result.reasonCode, 'identity-id')
})

test('evaluateLoginIdentity: explicit dedicated policy fails closed when response id is missing', () => {
  const result = baseline.evaluateLoginIdentity({ user: { email: EMAIL, role: 'learner' } }, EMAIL, STAGING, 6)
  assert.equal(result.ok, false)
  assert.equal(result.idMatch, false)
  assert.equal(result.reasonCode, 'identity-id')
})

test('evaluateLoginIdentity: explicit policy never inherits a legacy missing-id default', () => {
  const result = baseline.evaluateLoginIdentity({ user: { email: EMAIL, role: 'learner' } }, EMAIL, STAGING, 2)
  assert.equal(result.ok, false)
  assert.equal(result.idMatch, false)
  assert.equal(result.reasonCode, 'identity-id')
})

test('evaluateLoginIdentity: wrong email and wrong role fail', () => {
  const wrongEmail = baseline.evaluateLoginIdentity({ user: { id: 6, email: 'other@example.invalid', role: 'learner' } }, EMAIL, STAGING, 6)
  assert.equal(wrongEmail.ok, false)
  assert.equal(wrongEmail.reasonCode, 'identity-email')
  const wrongRole = baseline.evaluateLoginIdentity({ user: { id: 6, email: EMAIL, role: 'admin' } }, EMAIL, STAGING, 6)
  assert.equal(wrongRole.ok, false)
  assert.equal(wrongRole.reasonCode, 'identity-role')
})

test('evaluateLoginIdentity: malformed explicit policy fails closed', () => {
  for (const bad of [undefined, null, '', '6', 0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, 1.2]) {
    // An omitted or malformed explicit policy fails closed; there is no default.
    const result = baseline.evaluateLoginIdentity({ user: { id: 2, email: EMAIL, role: 'learner' } }, EMAIL, STAGING, bad)
    assert.equal(result.ok, false, String(bad))
    assert.equal(result.reasonCode, 'identity-id', String(bad))
  }
})

test('evaluateLoginIdentity: localhost/disposable semantics preserved', () => {
  const result = baseline.evaluateLoginIdentity({ user: { id: 999, email: EMAIL, role: 'learner' } }, EMAIL, 'http://localhost:3000', 6)
  assert.equal(result.ok, true)
  assert.equal(result.idMatch, true)
})

test('readUsersMeIdentity: uses safe GET and explicit expected learner id', async () => {
  const calls = []
  const requestContext = makeRequestContext({
    async getResponder(url, options) {
      calls.push({ url, options })
      return makeResponse({ status: 200, body: { user: { id: 6, email: EMAIL, role: 'learner' } } })
    },
  })
  const result = await baseline.readUsersMeIdentity(requestContext, STAGING, EMAIL, 6)
  assert.equal(result.ok, true)
  assert.equal(result.source, 'users-me')
  assert.equal(result.idMatch, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, STAGING + '/api/users/me')
  assert.equal(calls[0].options.headers.Origin, STAGING)
  assert.equal(calls[0].options.maxRedirects, 0)
})

test('readUsersMeIdentity: non-200/redirect refusal/malformed json fail with missing identity', async () => {
  for (const responder of [
    async () => makeResponse({ status: 401, body: { user: { id: 6, email: EMAIL, role: 'learner' } } }),
    async () => { return { status() { return 302 }, headers() { return { location: STAGING + '/login' } }, async json() { return {} } } },
  ]) {
    const requestContext = makeRequestContext({ getResponder: responder })
    const result = await baseline.readUsersMeIdentity(requestContext, STAGING, EMAIL, 6)
    assert.equal(result.ok, false)
  }
  const badJson = makeRequestContext({
    async getResponder() {
      return makeResponse({ status: 200, jsonThrows: true })
    },
  })
  const bad = await baseline.readUsersMeIdentity(badJson, STAGING, EMAIL, 6)
  assert.equal(bad.ok, false)
  assert.equal(bad.reasonCode, 'identity-missing')
})

function makeLoginHarness({ postBody = null, postJsonThrows = false, postStatus = 200, meBody = null, meStatus = 200, meJsonThrows = false, cookiePresent = true, learnStatus = 200, finalUrl = STAGING + '/learn' } = {}) {
  const notes = []
  const guardState = baseline.createGuardState()
  const postResponse = {
    status() { return postStatus },
    headers() { return {} },
    async json() {
      if (postJsonThrows) throw new Error('boom')
      return postBody
    },
  }
  const requestContext = makeRequestContext({
    async getResponder(url) {
      const u = new URL(url)
      if (u.pathname === '/login') return makeResponse({ status: 200 })
      if (u.pathname === '/api/users/me') {
        if (meJsonThrows) return makeResponse({ status: meStatus, jsonThrows: true })
        return makeResponse({ status: meStatus, body: meBody })
      }
      if (u.pathname === '/learn') return makeResponse({ status: learnStatus })
      return makeResponse({ status: 404 })
    },
  })
  const page = makePage({ postResponse, finalUrl, gotoStatus: learnStatus })
  // page.goto is used by navigateSafely; return response with status
  page.goto = async (url) => {
    const u = new URL(url)
    if (u.pathname === '/learn') return { status() { return learnStatus } }
    return { status() { return 200 } }
  }
  // waitForResponse returns postResponse and should count as post
  page.waitForResponse = async () => {
    guardState.loginPosts = 1
    guardState.loginStatus = postStatus
    return postResponse
  }
  const ctx = makeCtx({ cookies: cookiePresent ? [{ name: 'payload-token', value: 'token' }] : [] })
  return { page, ctx, requestContext, guardState, notes, note(msg) { notes.push(String(msg)) } }
}

test('loginViaRealForm: explicit dedicated ID6 succeeds when POST JSON unavailable but /me proves identity', async () => {
  const h = makeLoginHarness({ postJsonThrows: true, meBody: { user: { id: 6, email: EMAIL, role: 'learner' } } })
  const result = await baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 6)
  assert.equal(result.ok, true)
  assert.equal(result.identitySource, 'users-me')
  assert.equal(result.identityIdMatch, true)
  assert.equal(result.identityEmailMatch, true)
  assert.equal(result.identityRoleLearner, true)
  assert.equal(result.stage, 'authenticated')
  assert.equal(result.sessionCookiePresent, true)
})

test('loginViaRealForm: omitted expected learner id refuses before any navigation', async () => {
  const h = makeLoginHarness({ postBody: { user: { id: 2, email: EMAIL, role: 'learner' } } })
  const gotos = []
  h.page.goto = async (url) => { gotos.push(url); return { status() { return 200 } } }
  await assert.rejects(
    () => baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState),
    (err) => err && err.code === 'login-setup:identity-id' && err.diagnostics && err.diagnostics.stage === 'identity'
  )
  assert.deepEqual(gotos, [])
})

test('loginViaRealForm: explicitly supplied learner id 2 succeeds with /me id 2', async () => {
  const h = makeLoginHarness({ postJsonThrows: true, meBody: { user: { id: 2, email: EMAIL, role: 'learner' } } })
  const result = await baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 2)
  assert.equal(result.ok, true)
  assert.equal(result.identityIdMatch, true)
})

test('loginViaRealForm: preserves failed /me reason when POST JSON unavailable and /me mismatches id', async () => {
  const h = makeLoginHarness({ postJsonThrows: true, meBody: { user: { id: 2, email: EMAIL, role: 'learner' } } })
  await assert.rejects(
    () => baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 6),
    (err) => err && err.code === 'login-setup:identity-id' && err.diagnostics && err.diagnostics.stage === 'identity' && err.diagnostics.identitySource === 'none' && err.diagnostics.identityIdMatch === false && err.diagnostics.identityEmailMatch === true && err.diagnostics.identityRoleLearner === true
  )
})

test('loginViaRealForm: prefers meaningful POST mismatch over missing /me fallback', async () => {
  const h = makeLoginHarness({ postBody: { user: { id: 2, email: EMAIL, role: 'learner' } }, meBody: { nope: true } })
  await assert.rejects(
    () => baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 6),
    (err) => err && err.code === 'login-setup:identity-id' && err.diagnostics && err.diagnostics.stage === 'identity' && err.diagnostics.identityIdMatch === false && err.diagnostics.identityEmailMatch === true
  )
})

test('loginViaRealForm: missing/malformed /me and non-200 /me fail closed', async () => {
  const malformed = makeLoginHarness({ postJsonThrows: true, meJsonThrows: true })
  await assert.rejects(
    () => baseline.loginViaRealForm(malformed.page, malformed.ctx, malformed.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', malformed.note, malformed.guardState, 6),
    (err) => err && err.code === 'login-setup:identity-missing'
  )

  const non200 = makeLoginHarness({ postJsonThrows: true, meStatus: 500, meBody: {} })
  await assert.rejects(
    () => baseline.loginViaRealForm(non200.page, non200.ctx, non200.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', non200.note, non200.guardState, 6),
    (err) => err && err.code === 'login-setup:identity-missing'
  )
})

test('loginViaRealForm: absent cookie fails closed', async () => {
  const h = makeLoginHarness({ postBody: { user: { id: 6, email: EMAIL, role: 'learner' } }, cookiePresent: false })
  await assert.rejects(
    () => baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 6),
    (err) => err && err.code === 'login-setup:session-cookie-missing' && err.diagnostics.stage === 'session-cookie'
  )
})

test('loginViaRealForm: normal login-body success path still works', async () => {
  const h = makeLoginHarness({ postBody: { user: { id: 6, email: EMAIL, role: 'learner' } } })
  const result = await baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 6)
  assert.equal(result.ok, true)
  assert.equal(result.identitySource, 'login-json')
  assert.equal(result.identityIdMatch, true)
})

test('loginViaRealForm: malformed explicit policy fails closed', async () => {
  // id 2 would satisfy the legacy default, so this only fails when the explicit policy is validated.
  const h = makeLoginHarness({ postBody: { user: { id: 2, email: EMAIL, role: 'learner' } } })
  await assert.rejects(
    () => baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, null),
    (err) => err && err.code === 'login-setup:identity-id'
  )
})

test('loginViaRealForm: notes/diagnostics do not leak credential or secret values', async () => {
  const h = makeLoginHarness({ postBody: { user: { id: 6, email: EMAIL, role: 'learner' } } })
  const secret = 'super-secret-password'
  await baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, secret, 'scope', h.note, h.guardState, 6)
  const joined = h.notes.join('\n')
  assert.equal(joined.includes(secret), false)
  assert.equal(joined.includes('payload-token'), false)
})


test('explicit response IDs reject malformed/coercible values through helper and login', async () => {
  for (const id of [undefined, null, '', ' ', [6], { value: 6 }, true, '0x6', '6e0', '06', '6.0', ' 6 ', 0, -6, 6.1, Number.MAX_SAFE_INTEGER + 1]) {
    const user = { id, email: EMAIL, role: 'learner' }
    assert.equal(baseline.evaluateLoginIdentity({ user }, EMAIL, STAGING, 6).ok, false)
    const h = makeLoginHarness({ postJsonThrows: true, meBody: { user } })
    await assert.rejects(
      () => baseline.loginViaRealForm(h.page, h.ctx, h.requestContext, STAGING, STAGING, EMAIL, 'pw', 'scope', h.note, h.guardState, 6),
      err => err.code === 'login-setup:identity-id' && err.diagnostics.stage === 'identity'
    )
  }
  assert.equal(baseline.evaluateLoginIdentity({ user: { id: '6', email: EMAIL, role: 'learner' } }, EMAIL, STAGING, 6).ok, true)
})

// Exercise the real runner -> login -> /me chain. Page capture is deliberately
// unavailable: this test proves setup identity, not raster or axe acceptance.
test('shared runner threads dedicated policy into all four real login contexts', async () => {
  const oldSha = process.env.STAGING_COMMIT_SHA
  process.env.STAGING_COMMIT_SHA = 'b'.repeat(40)
  try {
    for (const id of [6, 2]) {
      const notes = []
      const browser = {
        async newContext() {
          const h = makeLoginHarness({ postJsonThrows: true, meBody: { user: { id, email: EMAIL, role: 'learner' } } })
          h.page.close = async () => {}
          return {
            ...h.ctx, request: h.requestContext,
            async addInitScript() {}, async addCookies() {}, async route() {}, async close() {},
            async newPage() { return h.page },
          }
        },
      }
      const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-identity-runner-'))
      await baseline.runVisualBaselineCase({ browser, installNetworkGuard: async () => {}, record: () => {},
        note: line => notes.push(line), redact: String, baseUrl: STAGING, outDir, target: 'staging',
        email: EMAIL, password: 'synthetic-password', expectedLearnerId: 6,
        adminCredentialLoader: () => null })
      const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'baseline/manifest.json')))
      const diagnosticNotes = notes.filter(line => line.includes('identityOk='))
      assert.equal(diagnosticNotes.length, 4)
      assert.equal(diagnosticNotes.filter(line => line.includes(`identityOk=${id === 6}`)).length, 4)
      assert.equal(manifest.captureIdentity.expectedLearnerId, 6)
      assert.equal(manifest.captureIdentity.learnerClass, 'dedicated-id-6')
      assert.equal(manifest.captureIdentity.identityVerified, id === 6)
      assert.equal(manifest.screenshotKind, 'fullPage')
      if (id === 2) {
        const refusals = manifest.captures.filter(c => c.loginDiagnostics)
        assert.equal(refusals.length, 24)
        assert.ok(refusals.every(c => c.loginDiagnostics.stage === 'identity' && c.loginDiagnostics.identityIdMatch === false))
      }
    }
  } finally {
    if (oldSha === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = oldSha
  }
})

test('shared runner refuses a missing expected learner id before opening any context (regression)', async () => {
  const oldSha = process.env.STAGING_COMMIT_SHA
  process.env.STAGING_COMMIT_SHA = 'b'.repeat(40)
  try {
    let contexts = 0
    const records = []
    const notes = []
    const browser = {
      async newContext() { contexts++; throw new Error('must not open a context') },
      async close() {},
    }
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-identity-missing-id-'))
    const ok = await baseline.runVisualBaselineCase({
      browser, installNetworkGuard: async () => {}, record: (entry) => records.push(entry),
      note: (line) => notes.push(line), redact: String, baseUrl: STAGING, outDir, target: 'staging',
      email: EMAIL, password: 'synthetic-password', adminCredentialLoader: () => null,
    })
    assert.equal(ok, false)
    assert.equal(contexts, 0)
    assert.ok(records.some((entry) => entry.name === 'visual baseline expected learner id' && entry.ok === false))
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'baseline/manifest.json'), 'utf8'))
    assert.equal(manifest.captures.length, 0)
    assert.equal(manifest.captureIdentity, null)
  } finally {
    if (oldSha === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = oldSha
  }
})

test('parseExpectedLearnerIdFromEnv: strict canonical positive integer only', () => {
  assert.deepEqual(baseline.parseExpectedLearnerIdFromEnv('6'), { ok: true, value: 6 })
  assert.deepEqual(baseline.parseExpectedLearnerIdFromEnv('1'), { ok: true, value: 1 })
  for (const bad of [undefined, null, '', ' ', '06', '+6', '-6', '6.0', '6e0', '0x6', ' 6', '6 ', 'abc', [6], { value: 6 }, true, '9007199254740992']) {
    assert.equal(baseline.parseExpectedLearnerIdFromEnv(bad).ok, false, String(bad))
  }
})

test('capture identity binding is privacy-safe and derived from successful logins', () => {
  const binding = baseline.buildCaptureIdentity({ expectedLearnerId: 6, identityVerified: true })
  assert.deepEqual(binding, {
    schemaVersion: baseline.CAPTURE_IDENTITY_SCHEMA,
    expectedLearnerId: 6,
    learnerClass: 'dedicated-id-6',
    identityVerified: true,
  })
  assert.equal(JSON.stringify(binding).includes(EMAIL), false)
  assert.equal(baseline.buildCaptureIdentity({ expectedLearnerId: undefined, identityVerified: true }), null)
  assert.equal(baseline.buildCaptureIdentity({ expectedLearnerId: 6 }).identityVerified, false)
  const validated = baseline.validateCaptureIdentity(binding, { expectedLearnerId: 6 })
  assert.equal(validated.ok, true)
  assert.equal(baseline.validateCaptureIdentity({ ...binding, identityVerified: 'true' }).ok, false)
  assert.equal(baseline.validateCaptureIdentity({ ...binding, learnerClass: 'other' }).ok, false)
  assert.equal(baseline.validateCaptureIdentity(binding, { expectedLearnerId: 2 }).ok, false)
  assert.equal(baseline.validateCaptureIdentity(binding, { email: EMAIL }).ok, true)
  assert.equal(baseline.extractCaptureIdentity({ captureIdentity: binding }).expectedLearnerId, 6)
  assert.equal(baseline.extractCaptureIdentity({}), null)
  assert.equal(baseline.extractCaptureIdentity({ captureIdentity: { ...binding, identityVerified: 'true' } }).invalid, true)
})


test('actual visual runner shares the gate across all twelve contexts and binds four admin cells once', async () => {
  const oldSha = process.env.STAGING_COMMIT_SHA
  process.env.STAGING_COMMIT_SHA = 'b'.repeat(40)
  const f = require('../../tests/fixtures/runner-session.cjs').fixture({appFetch: async () => Response.json({user: {id: 20, email: 'fresh@example.invalid', role: 'learner', disabled: false}})})
  f.session.adoptEnrollmentLearner({id: 20, email: 'fresh@example.invalid', cookie: {name: '__Host-tds-google-session', value: 'X'.repeat(43)}})
  let attached = 0, admins = 0
  const runnerSession = {...f.session,
    async attachGate(ctx) {attached++; await f.session.attachGate(ctx)},
    async bindAdmin(ctx) {admins++; return f.session.bindAdmin(ctx)},
  }
  const browser = {async newContext() {
    const h = makeLoginHarness({postJsonThrows: true, meBody: {user: {id: 6, email: EMAIL, role: 'learner'}}})
    h.page.close = async () => {}
    return {...h.ctx, request: h.requestContext, async addInitScript() {}, async addCookies() {}, async route() {}, async close() {}, async newPage() {return h.page}}
  }}
  try {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 't98-shared-visual-'))
    await baseline.runVisualBaselineCase({browser, installNetworkGuard: async () => {}, record: () => {}, note: () => {},
      redact: String, baseUrl: STAGING, outDir, target: 'staging', email: EMAIL, password: 'fixture-only', expectedLearnerId: 6,
      runnerSession, adminCredentialLoader: () => {throw Error('must-use-shared-admin')}})
    assert.equal(attached, 12)
    assert.equal(admins, 4)
    assert.equal(f.log.gate, 1)
    assert.equal(f.log.admin, 1)
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'baseline/manifest.json')))
    assert.equal(manifest.captures.length, 48)
    assert.equal(manifest.captureIdentity.identityVerified, true)
    assert.equal(manifest.captureIdentity.expectedLearnerId, 20)
    const diagnostics = manifest.captures.map(c => c.loginDiagnostics).filter(Boolean)
    assert.ok(diagnostics.length > 0)
    assert.ok(diagnostics.every(d => d.postCount === 0 && d.identitySource === 'users-me'))
  } finally {
    if (oldSha === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = oldSha
  }
})
