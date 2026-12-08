import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const qa = require('../ops/qa/q3-account-name.cjs')

const localEnv = {
  Q3_ONLY: 'account-name',
  Q3_DISPOSABLE_LOCAL: '1',
  BASE_URL: 'http://127.0.0.1:8963',
  OUT_DIR: '/srv/ops/qa/runs/q3',
  Q3_TEST_EMAIL: 'synthetic@example.invalid',
  Q3_TEST_PASSWORD: 'synthetic-password',
}

test('QA preconditions reject remote or non-disposable runs before any browser or request', () => {
  assert.deepEqual(qa.checkPreconditions(localEnv).invalid, [])
  assert.equal(qa.checkPreconditions(localEnv).baseUrl, 'http://localhost:8963')
  const remote = qa.checkPreconditions({ ...localEnv, BASE_URL: 'https://example.com' })
  assert.ok(remote.invalid.some(reason => /loopback/.test(reason)))
  assert.equal(remote.baseUrl, null)
  const prod = qa.checkPreconditions({ ...localEnv, Q3_DISPOSABLE_LOCAL: undefined })
  assert.ok(prod.invalid.some(reason => /DISPOSABLE/.test(reason)))
  const missing = qa.checkPreconditions({ BASE_URL: 'http://localhost:8963', Q3_DISPOSABLE_LOCAL: '1' })
  assert.ok(missing.invalid.some(reason => /OUT_DIR/.test(reason)))
  assert.ok(missing.invalid.some(reason => /Q3_TEST_EMAIL/.test(reason)))
  const unsafeInject = qa.checkPreconditions({ ...localEnv, Q3_DISPOSABLE_LOCAL: '0', Q3_INJECT_POST_SAVE_FAILURE: '1' })
  assert.ok(unsafeInject.invalid.some(reason => /INJECT/.test(reason)))
  assert.equal(qa.checkPreconditions({ ...localEnv, Q3_INJECT_POST_SAVE_FAILURE: '1' }).injectFailure, true)
})

test('the persisted theme cookie uses url without a conflicting path', () => {
  const cookies = qa.themeCookie('http://localhost:8963', 'dark')
  assert.deepEqual(cookies, [{ name: 'tdspace-theme', value: 'dark', url: 'http://localhost:8963' }])
  assert.equal(Object.hasOwn(cookies[0], 'path'), false)
})

test('the central API allowlist rejects foreign origins, methods, paths and query strings', () => {
  const origin = 'http://localhost:8963'
  assert.equal(qa.assertApiAllowed('POST', `${origin}/account/name`, origin).pathname, '/account/name')
  assert.equal(qa.assertApiAllowed('POST', `${origin}/auth/test-login`, origin).pathname, '/auth/test-login')
  for (const [method, url] of [
    ['POST', 'https://evil.example/account/name'],
    ['POST', `${origin}/admin/api/users`],
    ['PUT', `${origin}/account/name`],
    ['GET', `${origin}/account/name`],
    ['POST', `${origin}/account/name?redirect=https://evil.example`],
    ['POST', `${origin}/account/name#foreign`],
    ['POST', 'not-a-url'],
  ]) {
    assert.throws(() => qa.assertApiAllowed(method, url, origin), /api-/)
  }
})

test('API calls disable redirects for both Playwright requests and Node fetch', async () => {
  const origin = 'http://localhost:8963'
  const calls = []
  const ctx = { request: { post: async (url, options) => { calls.push({ kind: 'playwright', url, options }); return { status: () => 200 } } } }
  await qa.apiPost(ctx, `${origin}/account/name`, origin, { name: 'שלום' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.maxRedirects, 0)
  assert.ok(calls[0].options.timeout > 0)
  assert.equal(calls[0].options.data.name, 'שלום')

  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async (url, options) => {
      calls.push({ kind: 'fetch', url, options })
      // A loopback 302 to a foreign destination must NOT be followed.
      return { status: 302 }
    }
    const response = await qa.fetchPostNoOrigin(origin, origin, { name: 'שלום' }, 'session=value')
    assert.equal(response.status, 302)
    const fetchCall = calls.find(call => call.kind === 'fetch')
    assert.equal(fetchCall.options.redirect, 'manual')
    assert.ok(fetchCall.options.signal)
    assert.equal(calls.filter(call => call.kind === 'fetch').length, 1, 'no destination request after redirect')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('preflight, save, invalid-name, injection and restore helpers send the correct body shape', async () => {
  const origin = 'http://localhost:8963'
  const bodies = []
  const statuses = new Map([
    ['שלום מקורי', 200], ['שם חדש', 200], ['<b>שלום</b>', 400], ['שם אחר', 200],
  ])
  const ctx = { request: { post: async (_url, options) => {
    bodies.push(options.data)
    // Mirror the endpoint: extra body fields are refused before validation.
    if (Object.keys(options.data).join(',') !== 'name') return { status: () => 400 }
    return { status: () => statuses.get(options.data.name) ?? 400 }
  } } }
  assert.equal(await qa.postName(ctx, origin, origin, 'שלום מקורי'), 200) // preflight
  assert.equal(await qa.postName(ctx, origin, origin, 'שם חדש'), 200) // save
  assert.equal(await qa.postName(ctx, origin, origin, '<b>שלום</b>'), 400) // invalid
  assert.equal(await qa.postName(ctx, origin, origin, { name: 'שם אחר', email: 'synthetic@example.invalid' }), 400)
  assert.equal(await qa.restoreName(ctx, origin, origin, 'שלום מקורי'), 200)
  assert.deepEqual(bodies, [
    { name: 'שלום מקורי' }, { name: 'שם חדש' }, { name: '<b>שלום</b>' },
    { name: 'שם אחר', email: 'synthetic@example.invalid' }, { name: 'שלום מקורי' },
  ])
  await assert.rejects(qa.restoreName(ctx, origin, origin, 'unknown'), /restore-status/)
})

test('browser routing refuses redirect responses before the browser can follow them', async () => {
  for (const status of [200, 302, 307]) {
    let handler
    let continued = false
    let aborted = false
    let fulfilled = false
    let disposed = false
    await qa.installGuard({ route: async (_pattern, fn) => { handler = fn } }, 'http://localhost:8963')
    await handler({
      request: () => ({ method: () => 'POST', url: () => 'http://localhost:8963/account/name' }),
      continue: () => { continued = true },
      abort: async () => { aborted = true },
      fulfill: async () => { fulfilled = true },
      fetch: async options => {
        assert.equal(options.maxRedirects, 0)
        assert.ok(options.timeout > 0)
        return { status: () => status, dispose: async () => { disposed = true } }
      },
    })
    assert.equal(continued, false, 'browser must never receive route.continue for a redirectable request')
    assert.equal(aborted, status !== 200)
    assert.equal(fulfilled, status === 200)
    assert.equal(disposed, true)
  }
})

test('restore still runs and verifies after an injected post-save failure', async () => {
  const origin = 'http://localhost:8963'
  const steps = []
  const bodies = []
  const ctx = {
    request: { post: async (_url, options) => {
      bodies.push(options.data)
      return { status: () => 200 }
    } },
  }
  const page = {
    isClosed: () => false,
    goto: async () => ({ status: () => 200 }),
    waitForFunction: async (fn, args) => { steps.push(['verified', args]) },
    screenshot: async () => {},
    locator: () => ({ filter: () => ({ count: async () => 0 }) }),
  }
  qa.setOutDir(path.join(os.tmpdir(), 'opencode', 'q3-qa-offline'))
  assert.throws(() => qa.maybeInjectFailure({ Q3_DISPOSABLE_LOCAL: '1', Q3_INJECT_POST_SAVE_FAILURE: '1' }),
    /INJECT/)
  assert.equal(qa.maybeInjectFailure({ Q3_DISPOSABLE_LOCAL: '1', Q3_INJECT_POST_SAVE_FAILURE: '' }), false)
  assert.equal(qa.maybeInjectFailure({ Q3_DISPOSABLE_LOCAL: '0', Q3_INJECT_POST_SAVE_FAILURE: '1' }), false)
  await qa.restoreOriginal({ ctx, baseUrl: origin, origin, originalName: 'שלום מקורי', page,
    viewportLabel: '390', theme: 'light' })
  assert.deepEqual(bodies, [{ name: 'שלום מקורי' }])
  assert.deepEqual(steps, [['verified', ['[data-testid="account-name-value"]', 'שלום מקורי']]])
  assert.ok(qa.report.steps.at(-1).ok, 'restoration must succeed after the injected failure')
})
