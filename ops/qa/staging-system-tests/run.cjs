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
  const { credentialsFromEnv } = require('./credentials.cjs')
  let credentials
  try { credentials = credentialsFromEnv(process.env) }
  catch { console.error('Staging journeys BLOCKED: required password missing.'); process.exitCode = 1; return }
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
  const { isolated, createGateSession } = require('./context.cjs')
  const browser = await chromium.launch(chromiumLaunchOptions())
  const gateSession = createGateSession()
  try {
    for (const journey of [journeys.publicPagesJourney, journeys.learnerCourseJourney, journeys.realCourseJourney, journeys.adminJourney]) {
      let failed = false
      try { await journey(browser, { origin, ...credentials, learnerEmail, adminEmail, gateSession }, isolated) } catch { failed = true }
      if (failed) process.exitCode = 1
      console.log(`${failed ? 'FAIL' : 'PASS'} ${journey.name}`)
    }
  } finally { await browser.close() }
}
const deadline = setTimeout(() => { console.error('Staging system deadline exceeded.'); process.exit(1) }, 9 * 60 * 1000)
deadline.unref()
main().catch(() => { console.error('Staging system runner failed.'); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
