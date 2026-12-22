'use strict'
async function isolated(browser, config, width, work) {
  const { handleRoute, LOGIN_PATHS } = require('./request-policy.cjs')
  const { recordDenial, recordConsole } = require('./observations.cjs')
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: false })
  const state = { origin: config.origin, loginScope: null, readScope: null, expectedDenied: 0, expectedAbortURLs: new Set(), errors: false, initialGate: true, gate401Seen: false, gateConsoleSeen: false, denied: 0 }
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
    await context.route('**/*', route => handleRoute(route, state, deny))
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.setDefaultNavigationTimeout(30000)
    const initial = await page.goto(config.origin + '/')
    if (initial?.status() !== 401) throw new Error('Gate check failed.')
    const gate = page.locator('form[action="/_staging-gate/login"]')
    await gate.waitFor({ state: 'visible' })
    await gate.locator('input[name="password"]').fill(config.secret)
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
    await page.locator('form[action="/_staging-gate/login"]').waitFor({ state: 'hidden' })
    await work(page, state)
    await page.waitForTimeout(500)
    if (state.errors) throw new Error('Journey checks failed.')
  } finally {
    console.log(`INTERCEPT denied=${state.denied}; expected-blocked-view=${state.expectedDenied}; UNVERIFIED progress persistence`)
    await context.close()
  }
}
module.exports = { isolated }
