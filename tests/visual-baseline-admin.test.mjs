import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const vb = require('../ops/qa/visual-baseline.cjs')
const { ADMIN_ENV_FILE, loadAdminCredentials, adminIdentity, loginAdmin } = require('../ops/qa/visual-baseline-admin.cjs')
const origin = 'http://127.0.0.1:8800'
const email = 'synthetic-admin@example.invalid'
const password = 'SYNTHETIC_ADMIN_SECRET'
const content = `STAGING_ADMIN_QA_EMAIL='${email}'\nSTAGING_ADMIN_QA_PASSWORD=${password}\n`

function fileSystem(text = content, changes = {}) {
  const calls = []
  return {
    calls,
    openSync: (file) => { calls.push(file); assert.equal(file, ADMIN_ENV_FILE); return 42 },
    fstatSync: () => ({ isFile: () => true, uid: 0, mode: 0o100600, nlink: 1, ...changes }),
    readFileSync: () => text,
    closeSync: () => { calls.push('closed') },
  }
}

test('separate admin file loader gates before reading and refuses missing/unsafe credentials without values', () => {
  for (const baseUrl of ['https://unrecognized.invalid', 'https://gameofcreation.tech', origin + '/extra']) {
    const fs = fileSystem()
    assert.deepEqual(loadAdminCredentials({ target: 'staging', baseUrl, checkRequest: vb.checkRequest, fileSystem: fs }), { ok: false, reason: 'admin-origin-refused' })
    assert.equal(fs.calls.length, 0)
  }
  for (const baseUrl of [origin, vb.STAGING_ORIGIN]) {
    const fs = fileSystem()
    assert.deepEqual(loadAdminCredentials({ target: 'staging', baseUrl, checkRequest: vb.checkRequest, fileSystem: fs }), { ok: true, email, password })
    assert.deepEqual(fs.calls, [ADMIN_ENV_FILE, 'closed'])
  }
  for (const [text, changes] of [['', {}], [content, { mode: 0o100644 }], [content, { uid: 1 }], [content, { nlink: 2 }]]) {
    const result = loadAdminCredentials({ target: 'staging', baseUrl: origin, checkRequest: vb.checkRequest, fileSystem: fileSystem(text, changes) })
    assert.equal(result.ok, false)
    assert.ok(!JSON.stringify(result).includes(password))
    assert.ok(!JSON.stringify(result).includes(email))
  }
  const throwing = fileSystem()
  throwing.readFileSync = () => { throw new Error(password) }
  assert.deepEqual(loadAdminCredentials({ target: 'staging', baseUrl: origin, checkRequest: vb.checkRequest, fileSystem: throwing }), { ok: false, reason: 'admin-credentials-unavailable' })
})

test('admin identity requires matching enabled synthetic admin; dashboard cannot pass as a denial/login screen', () => {
  const user = { email, role: 'admin', disabled: false, testUser: true, name: 'Synthetic Operator' }
  assert.equal(adminIdentity({ user }, email).ok, true)
  for (const changes of [{ role: 'learner' }, { disabled: true }, { testUser: false }, { email: 'other@example.invalid' }]) {
    assert.deepEqual(adminIdentity({ user: { ...user, ...changes } }, email), { ok: false })
  }
  const good = { status: 200, finalPath: '/admin', requestedPath: '/admin', expectedPaths: ['/admin'],
    appliedTheme: 'light', requestedTheme: 'light', storedTheme: 'light', cookieTheme: 'light', horizontalOverflow: false,
    png: { ok: true, nonBlank: true }, luminanceDirectionValue: 'light-gt-dark', adminScreen: 'dashboard', requiresAdminDashboard: true }
  assert.equal(vb.evaluateCapture(good).ok, true)
  for (const changes of [{ status: 403 }, { status: 302 }, { adminScreen: 'login' }, { adminScreen: 'unknown' }, { finalPath: '/admin/login' }]) {
    assert.ok(vb.evaluateCapture({ ...good, ...changes }).reasons.includes('admin-dashboard-not-authenticated'))
  }
})

test('login endpoint allowlist is exact, same-origin and does not permit any admin mutation', () => {
  assert.equal(vb.classifyRequest({ url: origin + '/admin/api/users/login', method: 'POST', baseOrigin: origin, scope: 'visual-baseline:admin:fixture' }), null)
  for (const url of [origin + '/admin/api/users', origin + '/admin/api/users/login/extra', 'https://unrecognized.invalid/admin/api/users/login']) {
    assert.ok(vb.classifyRequest({ url, method: 'POST', baseOrigin: origin }))
  }
  assert.ok(vb.classifyRequest({ url: origin + '/admin/api/users/login', method: 'PATCH', baseOrigin: origin }))
})

test('admin login checks origin before browser use and sanitizes browser exceptions', async () => {
  let pages = 0
  const ctx = { newPage: async () => { pages++; throw new Error(password + email) } }
  await assert.rejects(loginAdmin({ ctx, baseOrigin: 'https://unrecognized.invalid', credentials: { ok: true, email, password }, checkRequest: vb.checkRequest }), { message: 'admin-login-refused' })
  assert.equal(pages, 0)
  // An error while creating a page must also be sanitized by the caller's setup boundary.
  const result = await loginAdmin({ ctx: { newPage: async () => ({ close: async () => {} }) }, baseOrigin: origin,
    credentials: { ok: true, email, password }, checkRequest: vb.checkRequest,
    navigateSafely: async () => { throw new Error(email + password) } }).catch((err) => err.message)
  assert.equal(result, 'admin-login-refused')
})

test('checked-in historical references stay evidence, new dashboard inventory cannot pass before capture', () => {
  const fs = require('node:fs')
  const manifest = JSON.parse(fs.readFileSync(new URL('../ops/qa/baselines/chi-9/manifest.json', import.meta.url), 'utf8'))
  assert.equal(manifest.captures.length, 56)
  assert.equal(manifest.pages.length, 56)
  assert.deepEqual(manifest.pendingCaptures, vb.buildMatrix().filter((cell) => cell.auth === 'admin'))
  const gaps = manifest.gaps.filter((gap) => gap.pageKey === 'admin-dashboard')
  assert.equal(gaps.length, 4)
  assert.ok(gaps.every((gap) => gap.fails && !gap.na && gap.reason === 'admin-dashboard-baseline-pending'))
  assert.ok(!manifest.exclusions.some((entry) => entry.routeTemplate === '/admin (dashboard)'))
})


test('effective baseline guard permits admin login only in admin contexts', async () => {
  for (const scope of ['visual-baseline:admin:390-light', 'visual-baseline:signed-out:390-light', 'visual-baseline:signed-in:390-light', 'visual-baseline', '']) {
    let handler
    await vb.installBaselineGuard({ route: async (_pattern, fn) => { handler = fn } }, scope, origin, () => {})
    const actions = []
    const route = {
      request: () => ({ url: () => origin + '/admin/api/users/login', method: () => 'POST' }),
      fetch: async () => { actions.push('fetch'); return { status: () => 200, headers: () => ({}), body: async () => Buffer.alloc(0) } },
      fulfill: async () => { actions.push('fulfill') },
      abort: async () => { actions.push('abort') },
    }
    await handler(route)
    assert.deepEqual(actions, scope.startsWith('visual-baseline:admin:') ? ['fetch', 'fulfill'] : ['abort'])
    assert.equal(vb.classifyRequest({ url: origin + '/auth/test-login', method: 'POST', baseOrigin: origin, scope }), null)
  }
  for (const scope of ['', 'visual-baseline:signed-out:390-light', 'visual-baseline:signed-in:390-light']) {
    assert.equal(vb.classifyRequest({ url: origin + '/admin/api/users/login', method: 'POST', baseOrigin: origin, scope }), 'write-method')
  }
})
