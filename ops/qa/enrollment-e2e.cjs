'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Staging-only course 4 proof. No cleanup, arbitrary identity or course parameter.
const path = require('node:path')
const fs = require('node:fs')
const registration = require('./google-registration.cjs')
const http = require('./google-registration-http.cjs')
const gateAuth = require('./staging-gate-auth.cjs')
const diagnostics = require('./enrollment-diagnostics.cjs')
const ORIGIN = registration.QA_ORIGIN
const ENTRY = '/courses/chronic-dehydration/enroll'
const LEGACY = '/courses/chronic-dehydration-1'
const COMPLETE = 'סימנתי כהושלם'
const COMPLETED = 'ביטול סימון כהושלם'

function prerequisites(env) {
  const missing = http.prerequisites({...env, QA_GOOGLE_RUN_ID: 'a'.repeat(32)})
  if (!env.EMAIL_CAPTURE_DIR || !path.isAbsolute(env.EMAIL_CAPTURE_DIR) || (env.EMAIL_PROVIDER !== undefined && env.EMAIL_PROVIDER !== 'log') || env.BREVO_API_KEY) missing.push('capture-config')
  if (env.EMAIL_TRANSPORT !== 'capture') missing.push('capture-transport')
  if (env.EMAIL_SENDING_ENABLED !== 'false') missing.push('sending-disabled')
  if (env.RENDER_EXTERNAL_HOSTNAME !== new URL(ORIGIN).hostname) missing.push('external-host')
  for (const key of ['SERVER_URL', 'NEXT_PUBLIC_SERVER_URL', 'BASE_URL']) {
    if (env[key] !== undefined && !registration.checkQaOrigin(env[key]).ok) missing.push('origin-marker')
  }
  if ((env.STAGING_GATE_ENABLED === '1' || env.STAGING_GATE_PASSWORD !== undefined) && !gateAuth.passwordValid(env.STAGING_GATE_PASSWORD)) missing.push('staging-gate-password')
  return missing
}

// Reuse registration's exact-filter HTTP contract, translating its legacy API
// spelling at the boundary to Payload's configured /admin/api route.
function createReadTransport(fetchImpl = globalThis.fetch, env = process.env) {
  const gateHeaders = gateAuth.createGateClient(fetchImpl, env)
  return async request => {
    try {
      const url = new URL(request.url)
      if (!http.requestAllowed(request.method, url) || !url.pathname.startsWith('/api/')) throw Error('read-policy')
      url.pathname = '/admin' + url.pathname
      const {method, headers, body: requestBody} = request
      const response = await fetchImpl(url, {method, headers: await gateHeaders(headers), body: requestBody, redirect: 'manual', signal: AbortSignal.timeout(15000)})
      const body = await response.text()
      if (Buffer.byteLength(body) > http.MAX_BODY_BYTES) throw Error('read-size')
      return {status: response.status, body, headers: response.headers, setCookies: []}
    } catch (error) {
      const safe = new Set(['read-policy', 'read-size', 'staging-gate-refused'])
      throw Error(safe.has(error?.message) ? error.message : 'read-transport-failed')
    }
  }
}

// One classifier for immediate admission and bounded bootstrap deferral.
function canonicalRequest(request, url = new URL(request.url())) {
  if (request.method() !== 'GET' || url.origin !== ORIGIN || url.username || url.password || url.hash
    || url.pathname !== '/learn/4' || speculative(request)) return null
  const lesson = url.searchParams.get('lesson')
  if (!/^[1-9]\d{0,14}$/.test(lesson || '') || url.searchParams.getAll('lesson').length !== 1) return null
  if ([...url.searchParams.keys()].some(key => !['lesson', '_rsc'].includes(key))) return null
  if (url.searchParams.has('_rsc') && (url.searchParams.getAll('_rsc').length !== 1 || !/^[A-Za-z0-9_-]{1,128}$/.test(url.searchParams.get('_rsc')))) return null
  return lesson
}

function speculative(request) {
  return Object.entries(request.headers?.() || {}).some(([name, value]) => name.toLowerCase() === 'next-router-prefetch'
    || typeof value === 'string' && ['purpose', 'sec-purpose'].includes(name.toLowerCase()) && /\bprefetch\b/i.test(value))
}

function progressBody(request) {
  let body
  try { body = JSON.parse(request.postData()) } catch { return null }
  if (!body || Object.keys(body).sort().join(',') !== 'action,courseId,lessonId'
    || body.courseId !== 4 || !Number.isSafeInteger(body.lessonId) || !/^[1-9]\d{0,14}$/.test(String(body.lessonId))
    || !['view', 'complete'].includes(body.action)) return null
  return body
}

// GETs never choose identity. A mounted initial-view attempt pins it, while the
// write itself remains blocked. Concurrent deferred reads share this immutable ID.
async function waitForObservedLesson(policy, timeout) {
  const deadline = Date.now() + timeout
  while (!policy.canonicalLesson && policy.hydrating && !policy.owned && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, Math.min(20, Math.max(1, deadline - Date.now()))))
  }
  return Boolean(policy.canonicalLesson)
}

async function admitRequest(request, policy, {timeout = 15000} = {}) {
  if (canonicalRequest(request) && policy.hydrating && !policy.owned) await waitForObservedLesson(policy, timeout)
  return allowed(request, policy)
}

function allowed(request, policy) {
  const url = new URL(request.url())
  if (url.origin !== ORIGIN || url.username || url.password) return false
  const p = url.pathname, method = request.method()
  if (method === 'GET') {
    if (speculative(request)) return false
    if (p === '/auth/google/callback') {
      return policy.state && url.searchParams.size === 2 && url.searchParams.get('state') === policy.state
        && url.searchParams.get('code') === registration.mockCode(policy.runID, 'login', policy.state)
    }
    if (p === '/learn/4' && url.search) {
      const lesson = canonicalRequest(request, url)
      if (!lesson) return false
      if (policy.lessons.includes('/learn/4/' + lesson) && policy.owned) return true
      return policy.hydrating && policy.canonicalLesson === lesson
    }
    if (url.search && !([LEGACY, LEGACY + '/enroll', ENTRY].includes(p) && url.search === '?ref=legacy')) return false
    return [LEGACY, LEGACY + '/enroll', ENTRY, '/learn/4', ...policy.lessons].includes(p)
      // Next webpack chunk names preserve route groups and dynamic segments.
      || /^\/_next\/static\/[A-Za-z0-9_./%~()[\]-]+$/.test(p)
      || /^\/(?:assets|fonts)\/[A-Za-z0-9_./%~-]+$/.test(p)
      || /^\/courses\/chronic-dehydration\/[A-Za-z0-9_-]+\.(?:css|svg|png|jpg|webp|woff2)$/.test(p)
      || ['/courses/masa-banishima/design.css', '/courses/masa-banishima/consent.css', '/favicon.ico'].includes(p)
  }
  if (method !== 'POST' || (request.postData() || '').length > 2048) return false
  if (p === '/auth/google/attempt') {
    if (policy.attempts >= 2 || request.postData() || url.searchParams.size !== 1 || url.searchParams.get('next') !== ENTRY) return false
    policy.attempts++
    return true
  }
  if (url.search) return false
  if (p === ENTRY + '/submit') {
    if (!policy.owned || policy.enrollments >= 1 || request.postData()) return false
    policy.enrollments++
    return true
  }
  if (p === '/api/progress-action' && !url.hash) {
    const body = progressBody(request)
    if (!body) return false
    if (!policy.owned) {
      if (policy.hydrating && body.action === 'view' && !policy.canonicalLesson) policy.canonicalLesson = String(body.lessonId)
      return false
    }
    if (!(policy.progressLessons || policy.lessons).includes('/learn/4/' + body.lessonId)) return false
    if (++policy.progress > 30) return false
    return true
  }
  return false
}

async function namedWait(reason, wait) {
  try { return await wait() } catch (error) {
    if (error?.name === 'TimeoutError') throw Object.assign(Error(reason), {name: 'TimeoutError'})
    throw error
  }
}

function demand(value, reason) { if (!value) throw Error(reason) }
// A selected outline can render before router.replace commits the canonical URL.
// This helper observes readiness only; the blocked mounted view binds the ID.
async function waitForFirstVideo(page, policy, {timeout = 15000} = {}) {
  const first = page.locator('[data-lesson-sidebar] ol > li').first().locator('button[aria-current="step"]:enabled')
  const canonical = url => url.origin === ORIGIN && !url.username && !url.password && url.pathname === '/learn/4' && !url.hash
    && url.searchParams.size === 1 && url.searchParams.getAll('lesson').length === 1
    && /^[1-9]\d{0,14}$/.test(url.searchParams.get('lesson') || '')
    && url.searchParams.get('lesson') === policy.canonicalLesson
  // Share one deadline across DOM and URL readiness, including a missing commit.
  const deadline = Date.now() + timeout
  const remaining = () => Math.max(1, deadline - Date.now())
  await namedWait('first-video-selection-timeout', () => first.waitFor({timeout: remaining()}))
  if (!await waitForObservedLesson(policy, remaining())) throw Object.assign(Error('initial-view-observation-timeout'), {name: 'TimeoutError'})
  await namedWait('canonical-url-timeout', () => page.waitForURL(canonical, {timeout: remaining(), waitUntil: 'commit'}))
  const url = new URL(page.url())
  demand(canonical(url) && await first.count() === 1 && await first.isVisible(), 'first-video-missing')
  return url.searchParams.get('lesson')
}

// The player mount is sufficient: external scripts/frames remain denied, so
// this also accepts the app's local iframe fallback without loading media.
async function waitForVideoPlayer(page, {timeout = 15000} = {}) {
  const deadline = Date.now() + timeout
  const remaining = () => Math.max(1, deadline - Date.now())
  await namedWait('video-activation-timeout', () => page.getByRole('button', {name: 'לצפייה בשיעור', exact: true}).click({timeout: remaining()}))
  const frame = page.locator('[data-lesson-player] iframe[src^="https://www.youtube-nocookie.com/embed/"]')
  await namedWait('video-player-timeout', () => frame.waitFor({state: 'visible', timeout: remaining()}))
  const src = new URL(await frame.getAttribute('src'))
  demand(src.origin === 'https://www.youtube-nocookie.com' && /^\/embed\/[\w-]{11}$/.test(src.pathname), 'video-player-invalid')
}

async function collection(transport, token, name, field, value, count) {
  const response = await http.call(transport, {method: 'GET',
    url: ORIGIN + '/api/' + name + '?' + new URLSearchParams({[`where[${field}][equals]`]: String(value), depth: '0', limit: '2',
      ...Object.fromEntries((name === 'users' ? ['id', 'email', 'role', 'disabled'] : name === 'enrollments' ? ['id', 'user', 'course', 'revokedAt'] : ['id']).map(key => [`select[${key}]`, 'true']))}),
    headers: {Authorization: 'JWT ' + token}})
  demand(response.ok, 'collection-transport')
  const result = http.collectionResult(response.response, {expectDocs: count})
  demand(result.ok, 'collection-count-or-pagination')
  return result.docs
}

async function runEnrollmentE2E({env = process.env, origin, target, browser, outDir, transport, runnerSession} = {}) {
  if (target !== 'staging' || !registration.checkQaOrigin(origin).ok) return {ok: false, step: 'prerequisites', reason: 'enrollment-origin-refused'}
  const missing = prerequisites(env)
  if (missing.length) return {ok: false, step: 'prerequisites', reason: 'enrollment-prerequisites-missing', missing}
  if (!browser || !outDir || !path.isAbsolute(outDir)) return {ok: false, step: 'prerequisites', reason: 'enrollment-options-invalid'}
  transport ||= runnerSession ? runnerSession.readTransport : createReadTransport(globalThis.fetch, env)
  // Always generated here: operators cannot replay an identity through options/env.
  const runID = registration.newRunID(), email = registration.syntheticEmail(runID, 'login')
  const policy = {runID, state: null, attempts: 0, enrollments: 0, progress: 0, owned: false, hydrating: false, lessons: []}
  let context, bindingFailure
  let step = 'setup'
  let bindInitialSession
  try {
    const admin = runnerSession ? {ok: true, token: (await runnerSession.admin()).token} : await http.adminLogin(transport, {origin: ORIGIN, email: env.TEST_USER_EMAIL, password: env.TEST_USER_PASSWORD})
    demand(admin.ok, 'admin-login')
    const token = admin.token
    await collection(transport, token, 'users', 'email', email, 0)
    context = await browser.newContext({serviceWorkers: 'block', reducedMotion: 'reduce', viewport: {width: 390, height: 844}})
    context.setDefaultTimeout(15000)
    const capture = registration.authorizeCapture()
    demand((await context.cookies()).length === 0, 'session-not-fresh')
    if (runnerSession) {
      await runnerSession.attachGate(context)
      demand((await context.cookies()).every(c => c.name === gateAuth.SESSION), 'session-not-fresh')
    }
    await context.addInitScript(() => {
      for (const name of ['Worker', 'SharedWorker']) {
        Object.defineProperty(globalThis, name, {value: class {constructor() {throw Error('qa-worker-denied')}}, writable: false, configurable: false})
      }
    })
    let page
    const gateNext = LEGACY
    let gatePhase = runnerSession ? 'done' : env.STAGING_GATE_PASSWORD !== undefined ? 'form' : 'off'
    let gateBody
    // Installed before any page exists: popup initial navigations, workers and
    // other targets never inherit the main page's OAuth/write authority.
    await context.route('**/*', async route => {
      let mainTarget = false
      try { mainTarget = route.request().frame() === page?.mainFrame() } catch { /* worker: deny */ }
      const destination = (await route.request().allHeaders())['sec-fetch-dest']
      if (!mainTarget || ['worker', 'sharedworker', 'serviceworker', 'iframe', 'frame'].includes(destination)) return route.abort('blockedbyclient')
      return route.continue()
    })
    await context.routeWebSocket('**/*', socket => socket.close())
    page = await context.newPage()
    // CDP checks every redirect hop. Playwright route() checks only the first
    // URL of a redirect chain and cannot safely bound the OAuth destination.
    const session = await context.newCDPSession(page)
    const redirects = []
    await session.send('Network.enable')
    session.on('Network.requestWillBeSent', event => {
      if (event.redirectResponse) redirects.push(event.redirectResponse)
    })
    await session.send('Fetch.enable', {patterns: [{urlPattern: '*'}]})
    session.on('Fetch.requestPaused', async event => {
      try {
        if (event.responseStatusCode !== undefined || event.responseErrorReason) {
          demand(gatePhase === 'posting' && event.request.url === ORIGIN + gateAuth.LOGIN && event.request.method === 'POST', 'staging-gate-refused')
          gateAuth.validateLogin(event.responseStatusCode, event.responseHeaders || [], gateNext)
          gatePhase = 'done'
          return await session.send('Fetch.continueResponse', {requestId: event.requestId})
        }
        let body = event.request.postData || ''
        if (event.request.hasPostData && !body && event.networkId) {
          body = (await session.send('Network.getRequestPostData', {requestId: event.networkId})).postData
        }
        const request = {url: () => event.request.url, method: () => event.request.method, postData: () => body, headers: () => event.request.headers}
        const url = new URL(request.url())
        if (gatePhase !== 'off' && gatePhase !== 'done') {
          if (gatePhase === 'form' && request.method() === 'GET' && url.href === gateAuth.formURL(gateNext)) {
            gatePhase = 'reading'
            return await session.send('Fetch.continueRequest', {requestId: event.requestId})
          }
          if (gatePhase === 'ready' && url.href === ORIGIN + gateAuth.LOGIN && request.method() === 'POST'
            && body === gateBody && Buffer.byteLength(body) <= 4096
            && Object.entries(event.request.headers).some(([key, value]) => key.toLowerCase() === 'origin' && value === ORIGIN)
            && Object.entries(event.request.headers).some(([key, value]) => key.toLowerCase() === 'content-type' && value === 'application/x-www-form-urlencoded')) {
            gatePhase = 'posting'
            gateBody = undefined
            return await session.send('Fetch.continueRequest', {requestId: event.requestId, interceptResponse: true})
          }
          throw Error('staging-gate-refused')
        }
        if (url.href === ORIGIN + '/learn/4' && policy.state && !policy.hydrating && !policy.owned) {
          const previousStep = step
          await bindInitialSession()
          step = previousStep
          policy.hydrating = true
        }
        if (url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') capture.set(url)
        else if (await admitRequest(request, policy)) return await session.send('Fetch.continueRequest', {requestId: event.requestId})
        await session.send('Fetch.failRequest', {requestId: event.requestId, errorReason: 'Aborted'})
      } catch (error) {
        bindingFailure ||= diagnostics.fromError(step, error)
        await session.send('Fetch.failRequest', {requestId: event.requestId, errorReason: 'Aborted'}).catch(() => {})
      }
    })
    if (gatePhase === 'form') {
      const form = await page.goto(gateAuth.formURL(gateNext), {waitUntil: 'networkidle'})
      demand(form?.status() === 401 && page.url() === gateAuth.formURL(gateNext), 'staging-gate-refused')
      const cookies = await context.cookies()
      demand(cookies.length === 1 && cookies[0].name === gateAuth.CSRF && cookies[0].domain === new URL(ORIGIN).hostname
        && cookies[0].path === '/' && cookies[0].secure && cookies[0].httpOnly && cookies[0].sameSite === 'Lax', 'staging-gate-refused')
      // DOM serialization normalizes attributes; validate the original response instead.
      gateAuth.parseForm(await form.text(), gateNext, cookies[0].value)
      gateBody = gateAuth.formBody(env.STAGING_GATE_PASSWORD, cookies[0].value, gateNext)
      gatePhase = 'ready'
      await page.locator('#gate-password').fill(env.STAGING_GATE_PASSWORD)
      await Promise.all([
        page.waitForURL(ORIGIN + ENTRY, {waitUntil: 'networkidle'}),
        page.locator('form[action="/_staging-gate/login"] button').click(),
      ])
      demand(gatePhase === 'done', 'staging-gate-refused')
      const afterGate = await context.cookies()
      demand(afterGate.length === 1 && afterGate[0].name === gateAuth.SESSION, 'session-not-fresh')
      demand(await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0), 'session-not-fresh')
    }
    step = 'legacy-redirects'
    for (const legacy of [LEGACY, LEGACY + '/enroll']) {
      const firstHop = redirects.length
      const response = await page.goto(ORIGIN + legacy + '?ref=legacy', {waitUntil: 'networkidle'})
      const hops = redirects.slice(firstHop)
      demand(hops.length === 1 && hops[0].url === ORIGIN + legacy + '?ref=legacy' && hops[0].status === 308, 'legacy-not-308')
      demand(page.url() === ORIGIN + ENTRY + '?ref=legacy' && response.status() === 200, 'entry-unavailable')
    }
    let screenshots = 0
    const shots = async label => {
      for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
        await context.addCookies([{name: 'tdspace-theme', value: theme, url: ORIGIN}])
        await page.emulateMedia({colorScheme: theme})
        await page.evaluate(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
        await page.setViewportSize({width, height: width === 390 ? 844 : 900})
        const loaded = await page.reload({waitUntil: 'networkidle'})
        demand(loaded.status() === 200, 'capture-response')
        demand(await page.locator(`html[data-${theme}]`).count() === 1, 'capture-theme')
        demand(await page.locator('main[dir="rtl"], html[dir="rtl"]').count() > 0, 'rtl-missing')
        demand(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal-overflow')
        await registration.screenshot(page, outDir, `${label}-${width}-${theme}.png`)
        demand(fs.statSync(path.join(outDir, `${label}-${width}-${theme}.png`)).size > 0, 'capture-file')
        screenshots++
      }
    }
    step = 'enroll-capture'
    await shots('enroll')
    step = 'google-attempt'
    await page.locator('form[action^="/auth/google/attempt"] button').click({noWaitAfter: true})
    let authorize
    for (let i = 0; i < 100 && !authorize; i++) {
      authorize = capture.take()
      if (!authorize) await new Promise(resolve => setTimeout(resolve, 50))
    }
    demand(authorize?.searchParams.get('redirect_uri') === ORIGIN + '/auth/google/callback', 'authorize-missing')
    policy.state = authorize.searchParams.get('state')
    demand(/^[\w-]{43}$/.test(policy.state), 'state-invalid')
    let user, bindSession, assertEnrollment, enrollmentID, assertOwned
    bindInitialSession = async () => {
      step = 'identity-binding'
      const users = await collection(transport, token, 'users', 'email', email, 1)
      user = users[0]
      demand(Number.isSafeInteger(user.id) && user.id > 0 && user.id !== 4 && user.email === email && user.role === 'learner' && user.disabled === false, 'identity-mismatch')
      demand((await http.exactUser(transport, {origin: ORIGIN, token, id: user.id, email})).ok, 'identity-binding')
      bindSession = async () => {
        const cookie = (await context.cookies(ORIGIN)).find(c => c.name === http.SESSION_COOKIE)
        demand(cookie && (await http.sessionUser(transport, {origin: ORIGIN, session: cookie.value, email})).user?.id === user.id, 'session-identity')
      }
      await bindSession()
      assertEnrollment = async () => {
        demand((await http.exactUser(transport, {origin: ORIGIN, token, id: user.id, email})).ok, 'identity-binding')
        const rows = await collection(transport, token, 'enrollments', 'user', user.id, 1)
        demand(rows[0].user === user.id && rows[0].course === 4 && rows[0].revokedAt === null, 'enrollment-row')
        return rows[0].id
      }
      step = 'enrollment-row'
      enrollmentID = await assertEnrollment()
      demand(Number.isSafeInteger(enrollmentID) && enrollmentID > 0, 'enrollment-row')
      assertOwned = async () => {
        demand((await http.exactUser(transport, {origin: ORIGIN, token, id: user.id, email})).ok, 'identity-binding')
        for (const [name, field, value] of [['payments', 'user', user.id], ['coupon-redemptions', 'user', user.id], ['course-consents', 'email', email], ['email-sends', 'user', user.id]]) await collection(transport, token, name, field, value, 0)
      }
      step = 'side-effect-audit'
      await assertOwned()
    }
    step = 'google-callback'
    await page.goto(ORIGIN + '/auth/google/callback?' + new URLSearchParams({state: policy.state, code: registration.mockCode(runID, 'login', policy.state)}), {waitUntil: 'networkidle'})
    demand(new URL(page.url()).pathname === '/learn/4', 'callback-return')
    // Preserve this mount until its asynchronous canonical replacement commits.
    step = 'lesson-discovery'
    // DOM order is the app's released lesson order; no assumed lesson IDs.
    const links = await page.locator('a[href^="/learn/4/"]').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')))
    policy.lessons = [...new Set(links.filter(href => /^\/learn\/4\/[1-9]\d*$/.test(href)))]
    demand(policy.lessons.length >= 1, 'later-lesson-missing')
    let selected = [policy.lessons[0], policy.lessons.at(-1)]
    const videoCourse = await page.locator('[data-lesson-sidebar]').count() > 0
    if (videoCourse) {
      const firstID = await waitForFirstVideo(page, policy)
      policy.lessons.unshift('/learn/4/' + firstID)
      // The released course's final unit is written-only; its outline anchor
      // shares the same ordered list as the first video button.
      const last = await page.locator('[data-lesson-sidebar] ol > li').last().locator('a').getAttribute('href')
      demand(policy.lessons.includes(last), 'later-lesson-missing')
      selected = ['/learn/4?lesson=' + firstID, last]
    }
    demand(selected[0] !== selected[1], 'later-lesson-missing')
    policy.progressLessons = selected.map(lesson => '/learn/4/' + (new URL(ORIGIN + lesson).searchParams.get('lesson') || lesson.split('/').at(-1)))
    policy.hydrating = false
    policy.owned = true
    const lessonID = lesson => Number(new URL(ORIGIN + lesson).searchParams.get('lesson') || lesson.split('/').at(-1))
    step = 'learn-capture'
    await shots('learn')
    for (const [index, lesson] of selected.entries()) {
      step = index === 0 ? 'first-lesson' : 'later-lesson'
      const view = namedWait('lesson-view-timeout', () => page.waitForResponse(r => new URL(r.url()).pathname === '/api/progress-action' && r.request().postDataJSON()?.action === 'view'))
      view.catch(() => {})
      await namedWait('lesson-navigation-timeout', () => page.goto(ORIGIN + lesson, {waitUntil: 'networkidle'}))
      demand(new URL(page.url()).pathname + new URL(page.url()).search === lesson && (await view).status() === 200, 'lesson-view')
      if (index === 0 && videoCourse) {
        demand(await page.locator('[data-lesson-player]').count() === 1, 'video-player-missing')
        await waitForVideoPlayer(page)
      }
      const saved = namedWait('progress-response-timeout', () => page.waitForResponse(r => new URL(r.url()).pathname === '/api/progress-action' && r.request().postDataJSON()?.action === 'complete'))
      saved.catch(() => {})
      await namedWait('completion-control-timeout', () => page.getByRole('button', {name: COMPLETE, exact: true}).click())
      const savedResponse = await saved
      demand(savedResponse.status() === 200, 'progress-save')
      const result = await savedResponse.json()
      demand(result.status === 'completed' && result.summary?.completedLessonIds?.includes(lessonID(lesson)), 'progress-save')
      await namedWait('completion-persistence-timeout', () => page.getByRole('button', {name: COMPLETED, exact: true}).waitFor())
      await page.reload({waitUntil: 'networkidle'})
      await namedWait('completion-persistence-timeout', () => page.getByRole('button', {name: COMPLETED, exact: true}).waitFor())
      await shots(index === 0 ? 'first-lesson' : 'later-lesson')
    }
    // Entry redirects enrolled learners, so repeat the exact empty form POST
    // through the browser's cookie jar, without inventing a second UI control.
    step = 'repeat-enrollment'
    const repeat = await page.evaluate(async entry => {
      const response = await fetch(entry + '/submit', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: ''})
      return {status: response.status, path: new URL(response.url).pathname}
    }, ENTRY)
    demand(redirects.some(r => r.url === ORIGIN + ENTRY + '/submit' && r.status === 303 && new URL(r.headers.location || r.headers.Location, ORIGIN).href === ORIGIN + '/learn/4'), 'repeat-redirect')
    demand(repeat.status === 200 && repeat.path === '/learn/4', 'repeat-redirect')
    demand(await assertEnrollment() === enrollmentID, 'repeat-row-changed')
    step = 'repeat-auth'
    // Repeat authentication with a fresh state, preserving the same derived subject.
    capture.take()
    await page.evaluate(entry => {
      const form = document.createElement('form')
      form.method = 'POST'; form.action = '/auth/google/attempt?next=' + encodeURIComponent(entry)
      document.body.appendChild(form); form.submit()
    }, ENTRY)
    let repeatedAuthorize
    for (let i = 0; i < 100 && !repeatedAuthorize; i++) {
      repeatedAuthorize = capture.take()
      if (!repeatedAuthorize) await new Promise(resolve => setTimeout(resolve, 50))
    }
    demand(repeatedAuthorize?.searchParams.get('redirect_uri') === ORIGIN + '/auth/google/callback', 'authorize-missing')
    const previousState = policy.state
    policy.state = repeatedAuthorize.searchParams.get('state')
    demand(/^[\w-]{43}$/.test(policy.state) && previousState !== policy.state, 'state-invalid')
    await page.goto(ORIGIN + '/auth/google/callback?' + new URLSearchParams({state: policy.state, code: registration.mockCode(runID, 'login', policy.state)}), {waitUntil: 'networkidle'})
    demand(new URL(page.url()).pathname === '/learn/4', 'callback-return')
    await bindSession()
    await collection(transport, token, 'users', 'email', email, 1)
    await assertOwned()
    demand(await assertEnrollment() === enrollmentID, 'repeat-row-changed')
    step = 'persistence'
    for (const lesson of selected) {
      await namedWait('lesson-navigation-timeout', () => page.goto(ORIGIN + lesson, {waitUntil: 'networkidle'}))
      await namedWait('completion-persistence-timeout', () => page.getByRole('button', {name: COMPLETED, exact: true}).waitFor())
    }
    demand(policy.enrollments === 1 && screenshots === 16, 'journey-incomplete')
    if (runnerSession) runnerSession.adoptEnrollmentLearner({id: user.id, email,
      cookie: (await context.cookies(ORIGIN)).find(c => c.name === http.SESSION_COOKIE)})
    return {ok: true, reason: null, counts: {enrollments: 1, repeatEnrollments: 1, completedLessons: 2, screenshots}}
  } catch (error) {
    return {ok: false, ...(bindingFailure || diagnostics.fromError(step, error))}
  } finally { if (context) await context.close().catch(() => {}) }
}
module.exports = {ORIGIN, ENTRY, LEGACY, prerequisites, createReadTransport, allowed, admitRequest, waitForFirstVideo, waitForVideoPlayer, runEnrollmentE2E}
