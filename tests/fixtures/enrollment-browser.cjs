'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Fully intercepted Chromium fixture: continue() is replaced by fulfillment.
// No socket, server, application database, live origin or provider is contacted.
const {ORIGIN, ENTRY, LEGACY} = require('../../ops/qa/enrollment-e2e.cjs')
const assert = require('node:assert/strict')
const {buildGoogleHandlers} = require('../../auth/google-handlers.ts')
const {qaClientConfig, qaExchangeMockCode, qaVerifyMockCredential} = require('../../auth/google-qa.ts')
const gateAuth = require('../../ops/qa/staging-gate-auth.cjs')
const {gateDocument, cookie: gateCookie} = require('../../staging/gate/response.ts')
const {enrollFreeCourse} = require('../../courses/free-enrollment-postgres.ts')
function fixture(realBrowser, mutation = {}) {
  let email, user, enrollments = [], completed = new Set(), repeats = 0
  let fulfilledGateCookies = []
  const log = {requests: [], screenshots: 0, identities: [], errors: [], deniedTargets: [], escapedTargets: [], closedSockets: 0, deniedCDP: []}
  const attempts = new Map()
  const config = qaClientConfig({APP_ENV: 'staging', QA_GOOGLE_MOCK_ENABLED: 'true',
    RENDER_SERVICE_ID: 'srv-dc3hk5gu01pc73emb7n0', SERVER_URL: ORIGIN,
    EMAIL_TRANSPORT: 'capture', EMAIL_CAPTURE_DIR: '/fixture/capture', EMAIL_SENDING_ENABLED: 'false'})
  // The actual enrollment contract runs against a tiny SQL-port fixture.
  const db = {async query(sql, values) {
    if (sql.includes('SELECT id FROM users')) return {rows: [{id: values[0]}]}
    if (sql.includes('SELECT id FROM courses')) return {rows: [{id: 4}]}
    if (sql.includes('INSERT INTO enrollments')) {
      if (!enrollments.length) enrollments = [{id: 70, user: values[0], course: values[1], revokedAt: null, ...mutation.row}]
      if (mutation.extraRow) enrollments.push({...enrollments[0], id: 71})
      return {rows: []}
    }
    if (sql.includes('SELECT revoked_at')) return {rows: [{revoked_at: null}]}
    throw Error('unexpected enrollment SQL')
  }}
  const handlers = buildGoogleHandlers({config: () => config, audit: outcome => log.errors.push(outcome),
    async exchange(code, verifier, cfg) {
      const token = qaExchangeMockCode(code, verifier, cfg)
      assert.ok(token, 'real seam PKCE contract'); return token
    },
    async verify(token, audience) {
      const claims = qaVerifyMockCredential(token, audience)
      assert.ok(claims, 'real seam identity contract'); return claims
    },
    async store() {return {
      async createAttempt(browser, state, next) {attempts.set(browser, {state, next})},
      async consumeAttempt(browser, state) {
        const attempt = attempts.get(browser)
        if (attempt?.state !== state) return null
        attempts.delete(browser); return {next: attempt.next, previousHash: null}
      },
      async signIn(identity, previous, intent) {
        assert.equal(intent, ENTRY)
        assert.equal(identity.email_verified, true)
        email = identity.email; log.identities.push(email)
        user = {id: 20, role: 'learner', disabled: false, email, ...mutation.user}
        const result = await enrollFreeCourse(db, 20)
        assert.equal(result.courseId, 4)
        return {id: 20, session: 'X'.repeat(43), ...result}
      },
    }},
  })
  async function authResponse(request, action) {
    // Only the pure release-policy helper reads process env; restore immediately.
    const saved = {APP_ENV: process.env.APP_ENV, SERVER_URL: process.env.SERVER_URL, NEXT_PUBLIC_SERVER_URL: process.env.NEXT_PUBLIC_SERVER_URL}
    Object.assign(process.env, {APP_ENV: 'staging', SERVER_URL: ORIGIN, NEXT_PUBLIC_SERVER_URL: ORIGIN})
    try {return await handlers[action](new Request(request.url(), {method: request.method(), headers: request.allHeaders ? await request.allHeaders() : request.headers()}))}
    finally {for (const [key, value] of Object.entries(saved)) {if (value === undefined) delete process.env[key]; else process.env[key] = value}}
  }
  const rows = docs => ({docs, totalDocs: docs.length, limit: 2, totalPages: 1, page: 1, pagingCounter: 1,
    hasNextPage: false, nextPage: null, hasPrevPage: false, prevPage: null, ...mutation.pagination})
  const raw = value => ({status: 200, body: JSON.stringify(value), headers: {}, setCookies: []})
  const appTransport = async request => {
    log.requests.push({method: request.method, path: new URL(request.url).pathname})
    const url = new URL(request.url), p = url.pathname
    if (p === '/api/users/login') return raw({token: 'fixture-only', user: {role: 'admin', disabled: false}})
    if (p === '/api/users/me') return raw({user: {...user, ...mutation.me}})
    if (p === '/api/users') {
      if (!user && mutation.collision) return raw(rows([{id: 20}]))
      return raw(rows(user ? [user] : []))
    }
    if (p === '/api/enrollments') return raw(rows(enrollments))
    if (p === '/api/email-sends' && mutation.emailSend) return raw(rows([{id: 1}]))
    return raw(rows([]))
  }
  const gatePassword = 'offline-gate-only'
  const csrfToken = 'fixture.csrf.signature', gateToken = 'fixture.access.signature'
  const gateLog = {transportForms: 0, transportPosts: 0, browserForms: 0, browserPosts: 0, fresh: 0}
  log.gate = gateLog
  function gateResponse(url, method, headers, body, browserSide = false) {
    const kind = browserSide ? 'browser' : 'transport'
    const gateMutation = browserSide ? {...mutation, ...mutation.browserGate} : mutation
    if (url.pathname !== gateAuth.LOGIN) return null
    if (method === 'GET') {
      gateLog[kind + 'Forms']++
      const next = url.searchParams.get('next')
      const response = gateDocument(csrfToken, next)
      if (gateMutation.gateFormExternal) return new Response('<form action="https://outside.example.invalid"></form>', {status: 401, headers: response.headers})
      if (gateMutation.gateFormCookie) response.headers.append('Set-Cookie', 'unrelated=secret; Path=/; Secure')
      return response
    }
    gateLog[kind + 'Posts']++
    const data = new URLSearchParams(body)
    assert.equal(headers.get('origin'), ORIGIN)
    assert.equal(headers.get('content-type'), 'application/x-www-form-urlencoded')
    assert.ok(headers.get('cookie')?.includes(gateAuth.CSRF + '=' + csrfToken))
    if (data.get('password') !== gatePassword || data.get('csrf') !== csrfToken) return gateDocument(csrfToken, data.get('next'), 401, true)
    const location = gateMutation.gateRedirect || data.get('next')
    const response = new Response(null, {status: 303, headers: {location}})
    response.headers.append('Set-Cookie', gateCookie(gateAuth.SESSION, gateToken, 43200))
    response.headers.append('Set-Cookie', gateCookie(gateAuth.CSRF, '', 0))
    if (gateMutation.gateLoginCookie) response.headers.append('Set-Cookie', '__Host-tds-google-session=unrelated; Path=/; Secure; HttpOnly')
    return response
  }
  const fetchImpl = async (target, opts) => {
    const url = new URL(target), headers = new Headers(opts.headers)
    if (mutation.fetchFailure) throw Error('offline-gate-only fixture.csrf.signature fixture.access.signature private-error')
    if (mutation.gated) {
      const response = gateResponse(url, opts.method, headers, opts.body)
      if (response) return response
      if (!headers.get('cookie')?.includes(gateAuth.SESSION + '=' + gateToken)) return new Response(null, {status: 401})
    }
    url.pathname = url.pathname.replace(/^\/admin\/api\//, '/api/')
    const response = await appTransport({url: url.href, ...opts, headers})
    return new Response(response.body, {status: response.status, headers: response.headers})
  }
  const transport = mutation.gated ? require('../../ops/qa/enrollment-e2e.cjs').createReadTransport(fetchImpl, {
    STAGING_GATE_ENABLED: '1', STAGING_GATE_PASSWORD: mutation.password === undefined ? gatePassword : mutation.password,
  }) : appTransport
  const html = content => `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><script>
    const mode = document.cookie.includes('tdspace-theme=dark') ? 'dark' : 'light';
    document.documentElement.setAttribute('data-'+mode,'');
    </script><style>body{margin:24px;font:18px sans-serif}html[data-dark]{background:#182024;color:#eee}button{min-height:44px}</style></head><body><main dir="rtl">${content}</main></body></html>`
  const serve = async route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname
    log.requests.push({method: request.method(), path: p})
    if (mutation.gated) {
      const headers = new Headers(request.allHeaders ? await request.allHeaders() : request.headers())
      const gated = gateResponse(url, request.method(), headers, request.postData(), true)
      if (gated) {
        fulfilledGateCookies = gated.headers.getSetCookie().map(value => ({name: 'Set-Cookie', value}))
        return route.fulfill({status: gated.status, headers: {
        ...Object.fromEntries([...gated.headers].filter(([name]) => name !== 'set-cookie')),
        'set-cookie': gated.headers.getSetCookie().join('\n'),
      }, body: await gated.text()})
      }
      if (!headers.get('cookie')?.includes(gateAuth.SESSION + '=' + gateToken)) return route.fulfill({status: 401, body: ''})
    }
    const redirect = (location, status = 303, extra = {}) => route.fulfill({status, headers: {location, ...extra}, body: ''})
    if ([LEGACY, LEGACY + '/enroll'].includes(p)) return redirect(ORIGIN + ENTRY + url.search, mutation.redirectStatus || 308)
    if (p === ENTRY) return route.fulfill({contentType: 'text/html', body: html(`<h1>Fixture enrollment</h1>${mutation.targets ? `<script>
      window.open('https://outside.example.invalid/popup');
      window.open('${ORIGIN}/admin/api/users');
      const frame=document.createElement('iframe'); frame.src='https://outside.example.invalid/frame'; document.body.appendChild(frame);
      new WebSocket('wss://outside.example.invalid/socket');
      new Worker('/assets/worker.js');
      </script>` : ''}<form method="post" action="/auth/google/attempt?next=${encodeURIComponent(ENTRY)}"><button type="submit">Continue</button></form>`)})
    if (p === '/auth/google/attempt' || p === '/auth/google/callback') {
      const response = await authResponse(request, p.endsWith('/attempt') ? 'attempt' : 'callback')
      return route.fulfill({status: response.status, headers: {
        location: response.headers.get('location'), 'set-cookie': response.headers.getSetCookie().join('\n'),
      }})
    }
    if (p === ENTRY + '/submit') {
      repeats++
      if (mutation.duplicateRepeat) enrollments.push({...enrollments[0], id: 72})
      return redirect('/learn/4')
    }
    if (p === '/api/progress-action') {
      const data = request.postDataJSON()
      if (mutation.progressFailure && data.action === 'complete') return route.fulfill({status: 500, body: '{}'})
      if (data.action === 'complete' && !mutation.noPersistence) completed.add(data.lessonId)
      return route.fulfill({contentType: 'application/json', body: JSON.stringify({status: data.action === 'complete' || completed.has(data.lessonId) ? 'completed' : 'in_progress', summary: {completedLessonIds: data.action === 'complete' ? [...completed, data.lessonId] : [...completed]}})})
    }
    if (p === '/learn/4' && url.searchParams.has('_rsc')) {
      log.hydrations = (log.hydrations || 0) + 1
      return route.fulfill({contentType: 'text/x-component', body: 'fixture RSC'})
    }
    if (p === '/_next/static/chunks/app/(learner)/learn/%5BcourseId%5D/page-fixture.js') return route.fulfill({contentType: 'application/javascript', body: 'window.chunkHydrated=true;document.querySelector("[aria-current]").disabled=false;'})
    if (p === '/learn/4' && !mutation.video) return route.fulfill({contentType: 'text/html', body: html('<h1>Fixture course</h1><ol><li><a href="/learn/4/10">First</a></li><li><a href="/learn/4/12">Later</a></li></ol>')})
    if (/^\/learn\/4\/(10|12)$/.test(p) || (p === '/learn/4' && mutation.video)) {
      const id = p === '/learn/4' ? 10 : Number(p.split('/').at(-1))
      return route.fulfill({contentType: 'text/html', body: html(`${p === '/learn/4' ? `<aside data-lesson-sidebar><ol><li><button aria-current="step" disabled>First video</button></li><li><a href="/learn/4/12">Later written unit</a></li></ol></aside><script src="/_next/static/chunks/app/(learner)/learn/%5BcourseId%5D/page-fixture.js"></script><script>if (!window.chunkHydrated) throw Error('route-group chunk blocked'); if (!location.search) {
        // Mounted ready LessonProgress emits independently of router/prefetch work.
        void fetch('/api/progress-action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({courseId:4,lessonId:10,action:'view'})}).catch(()=>{});
        const hydrate = async () => {
          ${mutation.prefetchFirst ? `await fetch('/learn/4?lesson=11&_rsc=next',{headers:{'Next-Router-Prefetch':${JSON.stringify(mutation.prefetchValue || '1')},RSC:'1'}}).catch(()=>{});` : ''}
          return fetch('/learn/4?lesson=10&_rsc=fixture',{headers:{RSC:'1'}});
        };
        hydrate().then(async r=>{
          if (!r.ok) throw Error('hydration fetch rejected');
          await new Promise(resolve => setTimeout(resolve, ${mutation.hydrationDelay || 0}));
          history.replaceState(null,'','/learn/4?lesson=10');
          window.hydrated=true;
        }).catch(()=>{document.body.textContent='hydration failed'; location.href='/learn/4?lesson=10'});
      }</script>` : ''}${p === '/learn/4' && !(mutation.missingPlayer && url.search) ? `<div data-lesson-player><button onclick="const f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/abcdefghijk';this.parentElement.append(f);this.remove()">לצפייה בשיעור</button></div>` : ''}<h1>Fixture lesson ${id}</h1><button id="complete">${completed.has(id) ? 'ביטול סימון כהושלם' : 'סימנתי כהושלם'}</button><script>
        const save = action => fetch('/api/progress-action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({courseId:4,lessonId:${id},action})});
        ${p === '/learn/4' && !url.search ? '' : "save('view');"} document.querySelector('#complete').onclick=async()=>{const r=await save('complete'); if(r.ok) document.querySelector('#complete').textContent='ביטול סימון כהושלם'};
        </script>`)})
    }
    return route.fulfill({status: 404, body: ''})
  }
  const browser = {async newContext(options) {
    const context = await realBrowser.newContext(options)
    if (mutation.gated) {assert.equal((await context.cookies()).length, 0); gateLog.fresh++}
    const sockets = context.routeWebSocket.bind(context)
    context.routeWebSocket = (pattern, handler) => sockets(pattern, socket => handler({close: () => {log.closedSockets++; return socket.close()}}))
    const contextRoute = context.route.bind(context)
    context.route = (pattern, handler) => contextRoute(pattern, route => handler({
      request: () => route.request(),
      abort: reason => {log.deniedTargets.push(route.request().url()); return route.abort(reason)},
      continue: () => {
        if (route.request().frame() !== context.pages()[0]?.mainFrame()) log.escapedTargets.push(route.request().url())
        return serve(route)
      },
    }))
    const newPage = context.newPage.bind(context)
    context.setDefaultTimeout(1500)
    // Retain a short timeout for negative fixture tests only.
    context.setDefaultTimeout = () => {}
    const originalCDP = context.newCDPSession.bind(context)
    context.newCDPSession = async page => {
      const cdp = await originalCDP(page), paused = new Map()
      return {
        on(name, handler) {
          cdp.on(name, event => {
            // Playwright's fulfill installs Set-Cookie separately and removes it
            // from CDP response headers. Restore the exact intercepted fixture
            // headers so the production per-hop response guard sees the wire contract.
            if (name === 'Fetch.requestPaused' && event.responseStatusCode !== undefined
              && new URL(event.request.url).pathname === gateAuth.LOGIN
              && !(event.responseHeaders || []).some(h => h.name.toLowerCase() === 'set-cookie')) {
              event.responseHeaders = [...(event.responseHeaders || []), ...fulfilledGateCookies]
            }
            paused.set(event.requestId, event); handler(event)
          })
        },
        async send(method, params) {
          if (method === 'Fetch.failRequest') log.deniedCDP.push(paused.get(params.requestId)?.request.url)
          if (method !== 'Fetch.continueRequest') return cdp.send(method, params)
          const event = paused.get(params.requestId)
          if (!event.redirectedRequestId) return cdp.send(method, params)
          const request = {
            url: () => event.request.url, method: () => event.request.method,
            postData: () => event.request.postData || '',
            postDataJSON: () => JSON.parse(event.request.postData || '{}'),
            headers: () => event.request.headers,
          }
          return serve({request: () => request, fulfill: ({status = 200, headers = {}, body = '', contentType}) => cdp.send('Fetch.fulfillRequest', {
            requestId: event.requestId, responseCode: status,
            responseHeaders: Object.entries({...headers, ...(contentType ? {'content-type': contentType} : {})}).flatMap(([name, value]) => (name === 'set-cookie' ? value.split('\n') : [value]).map(item => ({name, value: item}))),
            body: Buffer.from(body).toString('base64'),
          })})
        },
      }
    }
    context.newPage = async () => {
      const page = await newPage(), screenshot = page.screenshot.bind(page)
      page.on('pageerror', error => log.errors.push(error.message))
      page.screenshot = async options => {log.screenshots++; if (mutation.screenshotFailure) throw Error('fixture screenshot failure'); return screenshot(options)}
      return page
    }
    return context
  }}
  return {browser, transport, fetchImpl, log, get repeats() {return repeats}}
}
module.exports = {fixture}
