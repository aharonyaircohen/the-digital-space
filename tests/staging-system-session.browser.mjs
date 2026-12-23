import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createRequire } from 'node:module'
import policy from '../ops/qa/staging-system-tests/request-policy.cjs'
import guard from '../ops/qa/staging-system-tests/guard.cjs'
import journeys from '../ops/qa/staging-system-tests/journeys.cjs'
const { chromium } = createRequire(import.meta.url)('playwright')

// Chromium may attach navigation cookies after the interception event. Exercise
// that timing deterministically while keeping the real context jar and transport.
async function interceptedHeaders(request) {
  const headers = await request.allHeaders()
  if (request.isNavigationRequest()) delete headers.cookie
  for (const name of Object.keys(headers)) if (name.toLowerCase().startsWith('sec-fetch-')) delete headers[name]
  return headers
}

test('real browser login, learner navigation and logout preserve browser session headers offline', async () => {
  const learnerCookieNames = []
  const learnerMetadata = []
  const server = http.createServer((request, response) => {
    if (request.url === '/learn/4') learnerMetadata.push(['sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest'].map(name => request.headers[name]))
    if (request.url === '/learn/4') learnerCookieNames.push((request.headers.cookie || '').split('; ').map(pair => pair.split('=')[0]).sort())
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
    await context.addCookies([{ name: 'fixture-gate', value: 'gate', url: origin }])
    const state = { origin: guard.STAGING_ORIGIN, loginScope: null, readScope: 'learner' }
    let learnerNavigations = 0
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      assert.equal(url.origin, origin, 'Fixture must never contact Staging or another host')
      // Adapt only the target guard to loopback; exercise the real transport and browser headers.
      await policy.handleRoute({
        request: () => ({ url: () => guard.STAGING_ORIGIN + url.pathname + url.search,
          isNavigationRequest: () => request.isNavigationRequest(),
          method: () => request.method(), resourceType: () => request.resourceType(),
          redirectedFrom: () => request.redirectedFrom(), allHeaders: () => interceptedHeaders(request) }),
        fetch: async options => {
          if (url.pathname === '/learn/4') learnerNavigations++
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
    assert.deepEqual(learnerCookieNames, [['fixture-gate', 'payload-token']])
    assert.deepEqual(learnerMetadata, [['same-origin', 'navigate', 'document']])
    assert.ok((await context.cookies(origin)).some(cookie => cookie.name === 'payload-token'))
    assert.deepEqual(await (await page.goto(origin + '/learn')).json(), { hasSessionCookie: true })
    await journeys.logout(page, config, state)
    assert.equal(state.loginScope, null)
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})

test('navigation and fetch respect cookie paths and isolate anonymous contexts', async () => {
  const server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ cookies: (request.headers.cookie || '').split('; ').filter(Boolean).sort() }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    for (const authenticated of [true, false]) {
      const context = await browser.newContext({ serviceWorkers: 'block' })
      try {
        if (authenticated) await context.addCookies([
          { name: 'fixture-root', value: 'root', domain: '127.0.0.1', path: '/' },
          { name: 'fixture-admin', value: 'admin', domain: '127.0.0.1', path: '/admin' },
          { name: 'fixture-admin-child', value: 'child', domain: '127.0.0.1', path: '/admin/collections' },
        ])
        let denied = 0
        await context.route('**/*', async route => {
          const request = route.request()
          const url = new URL(request.url())
          assert.equal(url.origin, origin, 'Fixture must only contact loopback')
          await policy.handleRoute({
            request: () => ({ url: () => guard.STAGING_ORIGIN + url.pathname,
              isNavigationRequest: () => request.isNavigationRequest(),
              method: () => request.method(), resourceType: () => request.resourceType(),
              redirectedFrom: () => request.redirectedFrom(), allHeaders: () => interceptedHeaders(request) }),
            fetch: options => route.fetch(options),
            fulfill: options => route.fulfill(options), abort: () => route.abort(),
          }, { origin: guard.STAGING_ORIGIN }, () => denied++)
        })
        const page = await context.newPage()
        for (const path of ['/', '/admin', '/admin/collections/users', '/learn/4']) {
          const expected = authenticated
            ? ['fixture-root=root', ...(path.startsWith('/admin') ? ['fixture-admin=admin'] : []),
              ...(path.startsWith('/admin/collections') ? ['fixture-admin-child=child'] : [])].sort()
            : []
          assert.deepEqual((await (await page.goto(origin + path)).json()).cookies, expected, `navigation ${path}`)
          const result = await page.evaluate(async path => (await fetch(path)).json(), path)
          assert.deepEqual(result.cookies, expected, `fetch ${path}`)
        }
        assert.equal(denied, 0)
      } finally { await context.close() }
    }
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})

test('browser image transport does not label allowed cross-origin images same-origin and preserves existing metadata', async () => {
  const received = []
  const server = http.createServer((request, response) => {
    received.push({ path: request.url, site: request.headers['sec-fetch-site'], mode: request.headers['sec-fetch-mode'], dest: request.headers['sec-fetch-dest'] })
    if (request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><img src="https://images.unsplash.com/fixture.svg">')
    } else {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' })
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const context = await browser.newContext({ serviceWorkers: 'block' })
    let denied = 0
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const image = url.origin === 'https://images.unsplash.com'
      assert.ok(image || url.origin === origin, 'Fixture only permits its document and allowed image')
      await policy.handleRoute({
        request: () => ({
          url: () => image ? request.url() : guard.STAGING_ORIGIN + '/',
          method: () => request.method(), resourceType: () => request.resourceType(),
          isNavigationRequest: () => request.isNavigationRequest(),
          redirectedFrom: () => request.redirectedFrom(),
          allHeaders: async () => ({ ...await interceptedHeaders(request),
            ...(!image ? { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } : {}) }),
        }),
        // Rewrite the allowed external image transport to loopback: no external networking.
        fetch: options => route.fetch({ ...options, url: origin + (image ? '/fixture.svg' : '/') }),
        fulfill: options => route.fulfill(options), abort: () => route.abort(),
      }, { origin: guard.STAGING_ORIGIN }, () => denied++)
    })
    const page = await context.newPage()
    await page.goto(origin)
    assert.equal(await page.locator('img').evaluate(image => image.complete && image.naturalWidth === 1), true)
    assert.equal(denied, 0)
    assert.deepEqual(received, [
      { path: '/', site: 'none', mode: 'navigate', dest: 'document' },
      { path: '/fixture.svg', site: undefined, mode: undefined, dest: undefined },
    ])
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})

// Suppress the abort event deliberately: some intercepted requests never emit it.
test('expected blocked view drains without requestfailed at both viewport widths', { timeout: 15000 }, async () => {
  const { isolated } = await import('../ops/qa/staging-system-tests/context.cjs')
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<!doctype html><main><h1>Fixture</h1></main>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  try {
    for (const width of [1280, 390]) {
      const browserAdapter = { newContext: async options => {
        const context = await browser.newContext(options)
        return new Proxy(context, { get(target, key) {
          if (key === 'on') return (event, handler) => {
            if (event !== 'requestfailed') target.on(event, handler)
          }
          if (key === 'route') return (pattern, handler) => target.route(pattern, route => handler({
            request: () => route.request(),
            fetch: options => route.fetch({ ...options, url: `http://127.0.0.1:${server.address().port}/` }),
            fulfill: options => route.fulfill(options), abort: () => route.abort(),
          }))
          const value = target[key]
          return typeof value === 'function' ? value.bind(target) : value
        } })
      } }
      await isolated(browserAdapter, { origin: guard.STAGING_ORIGIN,
        gateSession: { attempted: true, storageState: { cookies: [], origins: [] } } }, width, async (page, state) => {
        state.readScope = 'learner'
        await page.evaluate(async () => {
          await fetch('/api/progress-action', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ courseId: 4, lessonId: 99, action: 'view' }) }).catch(() => {})
        })
        await state.settleRequests()
        assert.equal(state.denied, 1)
        assert.equal(state.expectedDenied, 1)
        assert.equal(state.errors, false)
      })
    }
  } finally {
    await browser.close()
    await new Promise(resolve => server.close(resolve))
  }
})

for (const width of [1280, 390]) {
  test(`Admin journey accepts benign dashboard alerts and rejects all other alerts at ${width}px`, { timeout: 60000 }, async () => {
    const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
    const origin = 'https://admin-fixture.invalid'
    try {
      const emptyAlertCases = Object.entries({
        label: '<div role="alert" aria-label="Failed to load collection data"></div>',
        labelledby: '<div role="alert" aria-labelledby="error-label"></div><span id="error-label">Failed to load collection data</span>',
        title: '<div role="alert" title="Failed to load collection data"></div>',
        icon: '<div role="alert"><svg width="24" height="24"><path d="M0 0h24v24H0z"/></svg></div>',
        image: '<div role="alert"><img alt="Failed to load collection data" width="24" height="24"></div>',
        nondiv: '<section role="alert"></section>',
      }).flatMap(([kind, markup]) => ['/admin', '/admin/collections/courses', '/admin/collections/users', '/admin/collections/course-waitlist-entries']
        .map(path => ({ scenario: `${kind}-${path}`, path, markup })))
      for (const scenario of ['valid', 'benign-dashboard', 'whitespace-dashboard', 'hebrew', 'dashboard-alert', 'courses-alert', 'users-alert', 'waitlist-alert',
        'courses-no-runs', 'dashboard-last-run-failed', 'courses-last-run-failed', 'dashboard-other-notice',
        'dashboard-near-match', 'overview-no-runs', 'overview-empty', 'overview-hidden', 'overview-error', ...emptyAlertCases.map(item => item.scenario)]) {
        const emptyAlertCase = emptyAlertCases.find(item => item.scenario === scenario)
        const invalidChrome = scenario === 'hebrew'
        const alertPath = emptyAlertCase?.path || { 'dashboard-alert': '/admin', 'courses-alert': '/admin/collections/courses',
          'users-alert': '/admin/collections/users', 'waitlist-alert': '/admin/collections/course-waitlist-entries',
          'courses-no-runs': '/admin/collections/courses', 'dashboard-last-run-failed': '/admin',
          'courses-last-run-failed': '/admin/collections/courses', 'dashboard-other-notice': '/admin',
          'dashboard-near-match': '/admin' }[scenario]
        const alertText = scenario === 'courses-no-runs' ? 'No runs recorded'
          : scenario.endsWith('last-run-failed') ? 'Last run failed'
            : scenario === 'dashboard-other-notice' ? 'Unexpected notice'
              : scenario === 'dashboard-near-match' ? 'No runs recorded today' : 'Failed to load collection data'
        const overviewAlert = scenario.startsWith('overview-')
          ? `<div role="alert"${scenario === 'overview-hidden' ? ' hidden' : ''}>${scenario === 'overview-empty' ? ''
            : scenario === 'overview-error' ? 'Failed to load overview' : 'No runs recorded'}</div>` : ''
        const visited = []
        const isolated = async (_browser, _config, viewport, work) => {
          if (viewport !== width) return
          const context = await browser.newContext({ viewport: { width, height: 900 } })
          try {
            await context.route('**/*', async route => {
              const path = new URL(route.request().url()).pathname
              if (path === '/api/users/login') return route.fulfill({ contentType: 'application/json',
                headers: { 'Set-Cookie': 'payload-token=fixture; Path=/; HttpOnly; Secure' },
                body: JSON.stringify({ user: { email: 'admin@example.invalid', role: 'admin', disabled: false } }) })
              if (path === '/api/users/logout') return route.fulfill({ headers: { 'Set-Cookie': 'payload-token=; Path=/; Max-Age=0; Secure' }, body: '{}' })
              visited.push(path)
              const names = { courses: 'Courses', users: 'Users', 'course-waitlist-entries': 'Waitlist entries' }
              const links = Object.entries(names).map(([slug, name]) => `<a href="/admin/collections/${slug}">${name}</a>`).join('')
              const title = names[path.split('/').at(-1)] || 'Dashboard'
              await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="en" dir="ltr"><head><style>[role="alert"] { min-height: 1px; }</style></head><body>
                <main><h1>${title}</h1>${path === '/admin' ? `<fieldset data-course-overview="compact">Overview${overviewAlert}</fieldset><div>${links}</div>` : '<table><tr><td>Authored content</td></tr></table>'}
                <div role="alert"></div><div role="alert">   </div>
                ${path === '/admin' && ['benign-dashboard', 'whitespace-dashboard'].includes(scenario)
                  ? `<div role="alert">${scenario === 'whitespace-dashboard' ? '  No runs recorded  ' : 'No runs recorded'}</div>` : ''}
                ${path === alertPath ? (emptyAlertCase?.markup || `<div role="alert">${alertText}</div>`) : '<div role="alert" hidden>Hidden historical notice</div>'}
                <button>${invalidChrome ? '\u05e9\u05dc\u05d5\u05dd' : 'Menu'}</button></main></body></html>` })
            })
            const page = await context.newPage()
            page.setDefaultTimeout(1000)
            await page.goto(origin + '/fixture')
            visited.length = 0
            await work(page, { settleRequests: async () => {} })
          } finally { await context.close() }
        }
        const run = journeys.adminJourney(browser, { origin, adminEmail: 'admin@example.invalid', secret: 'fixture' }, isolated)
        if (!['valid', 'benign-dashboard', 'whitespace-dashboard'].includes(scenario)) await assert.rejects(run, /Viewport journey checks failed/)
        else {
          await run
          assert.deepEqual(visited, ['/admin', '/admin/collections/courses', '/admin/collections/users', '/admin/collections/course-waitlist-entries'])
        }
      }
    } finally { await browser.close() }
  })
}

test('logout consumes a non-empty JSON body before the real request drain at both widths', { timeout: 15000 }, async () => {
  const { isolated } = await import('../ops/qa/staging-system-tests/context.cjs')
  const body = JSON.stringify({ message: 'Logged out', padding: 'x'.repeat(1024 * 1024) })
  const server = http.createServer((request, response) => {
    if (request.url === '/api/users/logout') {
      response.writeHead(200, { 'Content-Type': 'application/json',
        'Set-Cookie': 'payload-token=; Path=/; Max-Age=0; Secure' })
      response.end(body)
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><main><h1>Fixture</h1></main>')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  try {
    for (const width of [1280, 390]) {
      const browserAdapter = { newContext: async options => {
        const context = await browser.newContext(options)
        return new Proxy(context, { get(target, key) {
          if (key === 'route') return (pattern, handler) => target.route(pattern, route => handler({
            request: () => route.request(),
            fetch: options => route.fetch({ ...options, url: `http://127.0.0.1:${server.address().port}${new URL(route.request().url()).pathname}` }),
            fulfill: options => route.fulfill(options), abort: () => route.abort(),
          }))
          const value = target[key]
          return typeof value === 'function' ? value.bind(target) : value
        } })
      } }
      const config = { origin: guard.STAGING_ORIGIN,
        gateSession: { attempted: true, storageState: { cookies: [], origins: [] } } }
      await isolated(browserAdapter, config, width, async (page, state) => {
        await page.context().addCookies([{ name: 'payload-token', value: 'fixture', url: config.origin }])
        // Small/fast responses can finish without explicit consumption on some
        // Chromium versions; also verify the body was read before logout returns.
        await page.evaluate(() => {
          const fetch = window.fetch.bind(window)
          window.fetch = async (...args) => {
            const response = await fetch(...args)
            const arrayBuffer = response.arrayBuffer.bind(response)
            response.arrayBuffer = async () => {
              const body = await arrayBuffer()
              window.logoutBodyBytes = body.byteLength
              return body
            }
            return response
          }
        })
        let finished = false
        page.on('requestfinished', request => {
          if (new URL(request.url()).pathname === '/api/users/logout') finished = true
        })
        await journeys.logout(page, config, state)
        assert.equal(await page.evaluate(() => window.logoutBodyBytes), Buffer.byteLength(body))
        await state.settleRequests()
        assert.equal(finished, true)
        assert.equal(state.loginScope, null)
        assert.equal(state.errors, false)
        assert.equal(state.denied, 0)
      })
    }
  } finally {
    await browser.close()
    await new Promise(resolve => server.close(resolve))
  }
})
