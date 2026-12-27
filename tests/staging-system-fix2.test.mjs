import { test } from 'node:test'
import assert from 'node:assert/strict'
import guard from '../ops/qa/staging-system-tests/guard.cjs'
import policy from '../ops/qa/staging-system-tests/request-policy.cjs'
const { STAGING_ORIGIN: origin } = guard
const { requestDecision, handleRoute } = policy
const decide = (path, method = 'GET') => requestDecision({ origin, url: origin + path, method })

test('article image files allow only GET/HEAD with optional exact article prefix', () => {
  const base = '/admin/api/site-article-media/file/'
  for (const file of ['hero.webp', 'photo-1280.JPG', 'a_b.2.avif', 'a.png', 'a.gif']) {
    for (const query of ['', '?prefix=articles']) {
      for (const method of ['GET', 'HEAD']) assert.equal(decide(base + file + query, method), 'read')
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.equal(decide(base + file + query, method), 'block')
    }
  }
  for (const path of ['../users/me', '%2e%2e/a.png', 'a%2fb.png', 'a%5cb.png', 'a%00.png', 'a..png', 'nested/a.png', 'a.svg', 'a.js', 'a.png/extra', '', 'a.png?prefix=private', 'a.png?prefix=articles&prefix=articles', 'a.png?download=1', 'a.png?url=https://evil.invalid/a.png', 'a.png?prefix=articles&w=100']) assert.equal(decide(base + path), 'block', path)
  for (const path of ['/admin/api/site-article-media', '/admin/api/site-article-media/file', '/admin/api/users', '/admin/api/users/me', '/admin/api/other/file/a.png']) {
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(decide(path, method), 'block')
  }
})

test('encoded dynamic brackets are limited to Next static files', () => {
  for (const path of ['/_next/static/chunks/app/(landing)/courses/%5Bslug%5D/waitlist/page-abc.js', '/_next/static/chunks/app/(payload)/admin/%5b%5B...segments%5d%5D/page-abc.js']) {
    // Catch-all ... is a route name, not a dot-segment.
    for (const method of ['GET', 'HEAD']) assert.equal(decide(path, method), 'read', path)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(decide(path, method), 'block')
    for (const query of ['?', '?v=1']) assert.equal(decide(path + query), 'block')
  }
  for (const path of ['/images/%5Bslug%5D.png', '/fonts/%5bslug%5d.woff2', '/admin/api/%5Bslug%5D', '/learn/%5Bslug%5D', '/_next/static/a/../b.js', '/_next/static/a/./b.js', '/_next/static/a..js', '/_next/static/..%5Bslug%5D/a.js']) assert.equal(decide(path), 'block', path)
  for (const escape of ['%2e', '%2E%2e', '%2f', '%2F', '%5c', '%5C', '%00', '%25', '%255B', '%41', '%28', '%20', '%', '%5', '%GG']) assert.equal(decide('/_next/static/chunks/a' + escape + 'z.js'), 'block', escape)
})

test('routed learner navigation forwards full browser cookies instead of reduced headers', async () => {
  const browserHeaders = { cookie: 'fixture-gate=gate; payload-token=fixture', accept: 'text/html' }
  const calls = []
  const route = {
    request: () => ({ url: () => origin + '/learn/4', method: () => 'GET', redirectedFrom: () => null,
      headers: () => ({ cookie: 'fixture-gate=gate', accept: 'text/html' }), allHeaders: async () => { calls.push('headers'); return browserHeaders } }),
    fetch: async options => {
      calls.push('fetch')
      assert.deepEqual(options, { headers: browserHeaders, maxRedirects: 0, timeout: 30000 })
      return { status: () => options.headers?.cookie === browserHeaders.cookie ? 200 : 307 }
    },
    fulfill: async ({ response }) => { assert.equal(response.status(), 200); calls.push('fulfill') },
    abort: async () => assert.fail('Authenticated navigation aborted'),
  }
  await handleRoute(route, { origin, readScope: 'learner' }, () => assert.fail('Navigation denied'))
  assert.deepEqual(calls, ['headers', 'fetch', 'fulfill'])
})

test('blocked requests never read sensitive headers or reach upstream; auth redirects stay blocked', async () => {
  for (const [path, method, status] of [['/admin/api/users', 'POST', 200], ['/learn/4', 'GET', 307]]) {
    let fetched = 0, denied = 0, aborted = 0
    const route = {
      request: () => ({ url: () => origin + path, method: () => method, redirectedFrom: () => null,
        allHeaders: async () => { assert.equal(method, 'GET'); return {} } }),
      fetch: async options => { assert.equal(options.maxRedirects, 0); fetched++; return { status: () => status } },
      fulfill: async () => assert.fail('Unexpected fulfillment'), abort: async () => { aborted++ },
    }
    await handleRoute(route, { origin }, () => { denied++ })
    assert.equal(fetched, method === 'POST' ? 0 : 1)
    assert.equal(denied, 1)
    assert.equal(aborted, 1)
  }
})


test('raw encoded dot segments cannot normalize into reviewed routes', () => {
  for (const segment of ['%2e', '%2E', '%2e%2e', '%2E%2E', '.%2e', '%2e.', '.%2E', '%2E.']) {
    for (const path of ['/_next/static/chunks/' + segment + '/ok.js', '/x/' + segment + '/about', '/admin/api/site-article-media/file/x/' + segment + '/a.png?prefix=articles']) {
      for (const method of ['GET', 'HEAD']) assert.equal(decide(path, method), 'block', path)
    }
  }
})

test('absent navigation Cookie preserves context-scoped cookie-jar selection', async () => {
  let fulfilled = false
  const route = {
    request: () => ({ url: () => origin + '/learn/4', method: () => 'GET', redirectedFrom: () => null,
      allHeaders: async () => ({ accept: 'text/html' }) }),
    fetch: async options => {
      assert.equal(Object.hasOwn(options.headers, 'cookie'), false)
      assert.equal(options.maxRedirects, 0)
      return { status: () => 200 }
    },
    fulfill: async () => { fulfilled = true }, abort: async () => assert.fail('Unexpected abort'),
  }
  await handleRoute(route, { origin }, () => assert.fail('Unexpected denial'))
  assert.equal(fulfilled, true)
})
