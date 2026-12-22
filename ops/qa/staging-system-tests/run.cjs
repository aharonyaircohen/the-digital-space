#!/usr/bin/env node
'use strict'
const { validateTarget, STAGING_ORIGIN, TARGET_ERROR } = require('./guard.cjs')
async function main() {
  let origin
  try {
    if (process.argv.length !== 2) throw new Error(TARGET_ERROR)
    origin = validateTarget(process.env.STAGING_SYSTEM_BASE_URL ?? STAGING_ORIGIN)
  } catch { console.error(TARGET_ERROR); process.exitCode = 1; return }
  // No network-capable dependency is loaded before the target guard.
  const journeys = require('./journeys.cjs')
  const secret = process.env.WEB_APPS_PASSWORD
  if (typeof secret !== 'string' || !secret.trim()) {
    console.error('Staging journeys BLOCKED: WEB_APPS_PASSWORD missing.'); process.exitCode = 1; return
  }
  const learnerEmail = process.env.STAGING_LEARNER_EMAIL || 'r***@gmail.com'
  const adminEmail = process.env.STAGING_ADMIN_EMAIL || 'a***@gmail.com'
  // The brief provides masked defaults, not usable account addresses. Fail closed
  // rather than send a guessed identity and consume real login attempts.
  if ([learnerEmail, adminEmail].some(email => email.includes('*') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    console.error('Staging journeys BLOCKED: set unmasked STAGING_LEARNER_EMAIL and STAGING_ADMIN_EMAIL.'); process.exitCode = 1; return
  }
  // Playwright debug logs can contain form values and protocol cookies.
  delete process.env.DEBUG
  delete process.env.PWDEBUG
  const { chromium } = require('playwright')
  const { chromiumLaunchOptions } = require('../browser-launch.cjs')
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    for (const journey of [journeys.publicPagesJourney, journeys.learnerCourseJourney, journeys.realCourseJourney, journeys.adminJourney]) {
      let failed = false
      try { await journey(browser, { origin, secret, learnerEmail, adminEmail }, isolated) } catch { failed = true }
      if (failed) process.exitCode = 1
      console.log(`${failed ? 'FAIL' : 'PASS'} ${journey.name}`)
    }
  } finally { await browser.close() }
}
async function isolated(browser, config, width, work) {
  const { handleRoute, LOGIN_PATHS } = require('./request-policy.cjs')
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: false })
  const state = { origin: config.origin, loginScope: null, errors: false, initialGate: true, gate401Seen: false, gateConsoleSeen: false, denied: 0 }
  context.on('page', page => {
    page.on('pageerror', () => { state.errors = true })
    page.on('console', message => {
      if (message.type() !== 'error') return
      if (state.initialGate && !state.gateConsoleSeen && /^Failed to load resource: the server responded with a status of 401 \(Unauthorized\)$/.test(message.text())) state.gateConsoleSeen = true
      else state.errors = true
    })
  })
  context.on('response', response => {
    if (response.status() >= 500) state.errors = true
    if (response.status() === 401) {
      if (state.initialGate && !state.gate401Seen && response.request().isNavigationRequest() && response.url() === config.origin + '/') state.gate401Seen = true
      else state.errors = true
    }
  })
  const deny = () => { state.errors = true; state.denied++ }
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
    console.log(`INTERCEPT denied=${state.denied}; UNVERIFIED progress persistence`)
    await context.close()
  }
}
const deadline = setTimeout(() => { console.error('Staging system deadline exceeded.'); process.exit(1) }, 9 * 60 * 1000)
deadline.unref()
main().catch(() => { console.error('Staging system runner failed.'); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
