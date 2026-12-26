'use strict'
const DRAIN_DEADLINE_MS = 30000
const UI_TIMEOUT_MS = 10000
function waitForIdleUI(page, timeout = UI_TIMEOUT_MS) {
  return page.waitForFunction(() => {
    if (document.querySelector('[aria-busy="true"]')) return false
    return ![...document.querySelectorAll('[role="status"]')].some(el => /^(?:Loading|טוען)/.test((el.textContent || '').trim()))
  }, undefined, { timeout })
}
// The run owns this object; it never includes learner/Admin authentication.
function createGateSession() { return { attempted: false, storageState: null } }
async function isolated(browser, config, width, work) {
  const { handleRoute, LOGIN_PATHS } = require('./request-policy.cjs')
  const { recordDenial, recordConsole } = require('./observations.cjs')
  const gateSession = config.gateSession || createGateSession()
  const firstGate = !gateSession.attempted
  if (!firstGate && !gateSession.storageState) throw new Error('Gate bootstrap failed; refusing another login.')
  gateSession.attempted = true
  const context = await browser.newContext({ ...(firstGate ? {} : { storageState: gateSession.storageState }), viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: false })
  const pending = new Set()
  const state = { origin: config.origin, loginScope: null, readScope: null, expectedDenied: 0, expectedAbortURLs: new Set(), errors: false, initialGate: firstGate, gate401Seen: false, gateConsoleSeen: false, denied: 0 }
  // A fulfilled route can precede the browser's response event. Drain both
  // the handler and the browser lifecycle before evaluating observed errors.
  const requestCompletions = new Map()
  const completeRequest = request => {
    const complete = requestCompletions.get(request)
    requestCompletions.delete(request)
    complete?.()
  }
  context.on('requestfinished', completeRequest)
  context.on('requestfailed', completeRequest)
  state.settleRequests = async () => {
    if (!pending.size) return
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        state.errors = true
        reject(new Error('Routed request drain timed out.'))
      }, DRAIN_DEADLINE_MS)
    })
    try {
      // Recheck because more requests may arrive while a batch is pending.
      while (pending.size) await Promise.race([Promise.all([...pending]), deadline])
    } finally { clearTimeout(timer) }
  }
  context.on('page', page => {
    page.on('pageerror', () => { state.errors = true })
    page.on('console', message => recordConsole(state, message))
  })
  context.on('response', response => {
    if (response.status() >= 500) state.errors = true
    if (response.status() === 401) {
      if (state.initialGate && !state.gate401Seen && response.request().isNavigationRequest() && response.url() === config.origin + '/') state.gate401Seen = true
      else state.errors = true
    }
  })
  const deny = request => recordDenial(state, request)
  try {
    await context.routeWebSocket('**/*', socket => { deny(); socket.close() })
    await context.route('**/*', route => {
      const finished = new Promise(resolve => { requestCompletions.set(route.request(), resolve) })
      const handled = (async () => {
        try {
          await handleRoute({
            request: () => route.request(),
            fetch: options => route.fetch(options),
            fulfill: options => route.fulfill(options),
            // Aborts need no response-body drain, and may emit no lifecycle event.
            abort: async () => {
              try { return await route.abort() }
              finally { completeRequest(route.request()) }
            },
          }, state, deny)
        } catch { state.errors = true }
      })()
      const task = Promise.all([handled, finished]).then(() => { pending.delete(task) })
      pending.add(task)
      return handled
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.setDefaultNavigationTimeout(30000)
    const initial = await page.goto(config.origin + '/')
    if (firstGate) {
      if (initial?.status() !== 401) throw new Error('Gate check failed.')
      const gate = page.locator('form[action="/_staging-gate/login"]')
      await gate.waitFor({ state: 'visible' })
      await gate.locator('input[name="password"]').fill(config.gatePassword ?? config.secret)
      state.loginScope = 'gate'
      try {
        const [response] = await Promise.all([
          page.waitForResponse(response => new URL(response.url()).pathname === LOGIN_PATHS.gate && response.request().method() === 'POST'),
          gate.locator('button[type="submit"]').click(),
        ])
        if (response.status() !== 200) throw new Error('Gate check failed.')
        await response.finished()
        await page.waitForURL(config.origin + LOGIN_PATHS.gate)
        await page.waitForLoadState('domcontentloaded')
      } finally { state.loginScope = null; state.initialGate = false }
      const unlocked = await page.goto(config.origin + '/')
      if (unlocked?.status() !== 200) throw new Error('Gate check failed.')
    } else if (initial?.status() !== 200) throw new Error('Gate check failed.')
    await page.locator('form[action="/_staging-gate/login"]').waitFor({ state: 'hidden' })
    await page.locator('main').first().waitFor({ state: 'visible' })
    await waitForIdleUI(page)
    await state.settleRequests()
    if (state.errors) throw new Error('Gate check failed.')
    if (firstGate) gateSession.storageState = await context.storageState()
    await work(page, state)
    await state.settleRequests()
    if (state.errors) throw new Error('Journey checks failed.')
  } finally {
    console.log(`INTERCEPT denied=${state.denied}; expected-blocked-view=${state.expectedDenied}; UNVERIFIED progress persistence`)
    await context.close()
  }
}
module.exports = { isolated, waitForIdleUI, createGateSession }
