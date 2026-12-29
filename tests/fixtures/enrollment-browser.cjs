'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Fully intercepted Chromium fixture: continue() is replaced by fulfillment.
// No socket, server, application database, live origin or provider is contacted.
const {ORIGIN, ENTRY, LEGACY} = require('../../ops/qa/enrollment-e2e.cjs')
const {syntheticEmail} = require('../../ops/qa/google-registration.cjs')
function fixture(realBrowser, mutation = {}) {
  let email, user, attempts = 0, enrollments = [], completed = new Set(), repeats = 0
  const log = {requests: [], screenshots: 0, identities: [], errors: []}
  const rows = docs => ({docs, totalDocs: docs.length, limit: 2, totalPages: 1, page: 1, pagingCounter: 1,
    hasNextPage: false, nextPage: null, hasPrevPage: false, prevPage: null, ...mutation.pagination})
  const raw = value => ({status: 200, body: JSON.stringify(value), headers: {}, setCookies: []})
  const transport = async request => {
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
  const html = content => `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><script>
    const mode = document.cookie.includes('tdspace-theme=dark') ? 'dark' : 'light';
    document.documentElement.setAttribute('data-'+mode,'');
    </script><style>body{margin:24px;font:18px sans-serif}html[data-dark]{background:#182024;color:#eee}button{min-height:44px}</style></head><body><main dir="rtl">${content}</main></body></html>`
  const serve = async route => {
    const request = route.request(), url = new URL(request.url()), p = url.pathname
    log.requests.push({method: request.method(), path: p})
    const redirect = (location, status = 303, extra = {}) => route.fulfill({status, headers: {location, ...extra}, body: ''})
    if (p === LEGACY) return redirect(ORIGIN + ENTRY, mutation.redirectStatus || 308)
    if (p === ENTRY) return route.fulfill({contentType: 'text/html', body: html(`<h1>Fixture enrollment</h1><form method="post" action="/auth/google/attempt?next=${encodeURIComponent(ENTRY)}"><button type="submit">Continue</button></form>`)})
    if (p === '/auth/google/attempt') {
      const state = String(++attempts).padStart(3, '0') + 'S'.repeat(40)
      return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({state, redirect_uri: ORIGIN + '/auth/google/callback'}))
    }
    if (p === '/auth/google/callback') {
      const [, entry, runID] = url.searchParams.get('code').split('.')
      email = syntheticEmail(runID, entry); log.identities.push(email)
      user = {id: 20, role: 'learner', disabled: false, email, ...mutation.user}
      if (!enrollments.length) enrollments = [{id: 70, user: 20, course: 4, revokedAt: null, ...mutation.row}]
      if (mutation.extraRow) enrollments.push({...enrollments[0], id: 71})
      return redirect(ORIGIN + '/learn/4', 303, {'set-cookie': '__Host-tds-google-session=' + 'X'.repeat(43) + '; Secure; HttpOnly; Path=/'})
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
    if (p === '/learn/4' && !mutation.video) return route.fulfill({contentType: 'text/html', body: html('<h1>Fixture course</h1><ol><li><a href="/learn/4/10">First</a></li><li><a href="/learn/4/12">Later</a></li></ol>')})
    if (/^\/learn\/4\/(10|12)$/.test(p) || (p === '/learn/4' && mutation.video)) {
      const id = p === '/learn/4' ? 10 : Number(p.split('/').at(-1))
      return route.fulfill({contentType: 'text/html', body: html(`${p === '/learn/4' ? '<aside data-lesson-sidebar><ol><li><button aria-current="step">First video</button></li><li><a href="/learn/4/12">Later written unit</a></li></ol></aside><script>history.replaceState(null,"","/learn/4?lesson=10")</script>' : ''}<h1>Fixture lesson ${id}</h1><button id="complete">${completed.has(id) ? 'ביטול סימון כהושלם' : 'סימנתי כהושלם'}</button><script>
        const save = action => fetch('/api/progress-action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({courseId:4,lessonId:${id},action})});
        save('view'); document.querySelector('#complete').onclick=async()=>{const r=await save('complete'); if(r.ok) document.querySelector('#complete').textContent='ביטול סימון כהושלם'};
        </script>`)})
    }
    throw Error('unexpected fixture route')
  }
  const browser = {async newContext(options) {
    const context = await realBrowser.newContext(options)
    const newPage = context.newPage.bind(context)
    context.setDefaultTimeout(1500)
    // Retain a short timeout for negative fixture tests only.
    context.setDefaultTimeout = () => {}
    const originalCDP = context.newCDPSession.bind(context)
    context.newCDPSession = async page => {
      const cdp = await originalCDP(page), paused = new Map()
      return {
        on(name, handler) {
          cdp.on(name, event => {paused.set(event.requestId, event); handler(event)})
        },
        async send(method, params) {
          if (method !== 'Fetch.continueRequest') return cdp.send(method, params)
          const event = paused.get(params.requestId)
          const request = {
            url: () => event.request.url, method: () => event.request.method,
            postData: () => event.request.postData || '',
            postDataJSON: () => JSON.parse(event.request.postData || '{}'),
          }
          return serve({request: () => request, fulfill: ({status = 200, headers = {}, body = '', contentType}) => cdp.send('Fetch.fulfillRequest', {
            requestId: event.requestId, responseCode: status,
            responseHeaders: Object.entries({...headers, ...(contentType ? {'content-type': contentType} : {})}).map(([name, value]) => ({name, value})),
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
  return {browser, transport, log, get repeats() {return repeats}}
}
module.exports = {fixture}
