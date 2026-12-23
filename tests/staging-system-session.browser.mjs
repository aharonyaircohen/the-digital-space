import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import policy from '../ops/qa/staging-system-tests/request-policy.cjs'
import guard from '../ops/qa/staging-system-tests/guard.cjs'
import journeys from '../ops/qa/staging-system-tests/journeys.cjs'
const { chromium } = createRequire(import.meta.url)('playwright')

test('real browser login, learner navigation and logout preserve browser session headers offline', async () => {
  const server = http.createServer((request, response) => {
    if (request.url === '/api/users/login' && request.method === 'POST') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'payload-token=offline-fixture; Path=/; HttpOnly; SameSite=Lax' })
      response.end(JSON.stringify({ user: { email: 'learner@example.invalid', role: 'learner', disabled: false } }))
    } else if (request.url === '/api/users/logout' && request.method === 'POST') {
      response.writeHead(200, { 'Set-Cookie': 'payload-token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' })
      response.end('{}')
    } else if (request.url === '/learn') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ hasSessionCookie: Boolean(request.headers.cookie?.includes('payload-token=')) }))
    } else if (request.url === '/learn/4' && !request.headers.cookie?.includes('payload-token=offline-fixture')) {
      response.writeHead(307, { Location: '/login?next=%2Flearn%2F4' })
      response.end()
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><main><h1>Offline fixture</h1></main>')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const state = { origin: guard.STAGING_ORIGIN, loginScope: null, readScope: 'learner' }
    let learnerNavigations = 0
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      assert.equal(url.origin, origin, 'Fixture must never contact Staging or another host')
      // Adapt only the target guard to loopback; exercise the real transport and browser headers.
      await policy.handleRoute({
        request: () => ({ url: () => guard.STAGING_ORIGIN + url.pathname + url.search,
          method: () => request.method(), resourceType: () => request.resourceType(),
          redirectedFrom: () => request.redirectedFrom(), allHeaders: async () => {
            const headers = await request.allHeaders()
            // Simulate browser cookie suppression while the API jar remains populated.
            if (url.pathname === '/learn') delete headers.cookie
            return headers
          } }),
        fetch: async options => {
          if (url.pathname === '/learn/4') {
            assert.match(options.headers.cookie || '', /payload-token=offline-fixture/)
            learnerNavigations++
          }
          return route.fetch(options)
        },
        fulfill: options => route.fulfill(options), abort: () => route.abort(),
      }, state, () => assert.fail('Unexpected offline policy denial'))
    })
    const page = await context.newPage()
    await page.goto(origin)
    const config = { origin, learnerEmail: 'learner@example.invalid', secret: 'offline-fixture' }
    await journeys.authenticate(page, config, state, 'learner')
    assert.equal(state.loginScope, null)
    assert.equal((await page.goto(origin + '/learn/4')).status(), 200)
    assert.equal(new URL(page.url()).pathname, '/learn/4')
    assert.equal(learnerNavigations, 1)
    assert.ok((await context.cookies(origin)).some(cookie => cookie.name === 'payload-token'))
    assert.deepEqual(await (await page.goto(origin + '/learn')).json(), { hasSessionCookie: false })
    await journeys.logout(page, config, state)
    assert.equal(state.loginScope, null)
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})
