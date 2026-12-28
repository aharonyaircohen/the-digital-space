'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */

// KOD-134 reusable staging-only Google registration browser case.
//
// This is the single browser journey used by both the QA runner entrypoint and
// the CHI-9 post-deploy gate. It never contacts Google: the authorization
// navigation is intercepted, and the real callback is then driven with the
// bounded synthetic code. All external requests are blocked, and screenshots
// mask identity text and inputs.
//
// No raw DOM, HTML, HAR, response body or email address is ever logged.

const crypto = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')

const QA_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const SERVICE_ID = 'srv-dc3hk5gu01pc73emb7n0'
const RUN_ID = /^[a-f0-9]{32}$/
const ENTRIES = ['login', 'course']
const CODE_PREFIX = 'kod134-qa-code'
const PROTECTED_COURSES = [2, 17530, 17532]
const PROTECTED_USER = 4
const MASKED = '***'

function checkQaOrigin(value) {
  let url
  try { url = new URL(String(value || '')) } catch { return { ok: false, reason: 'origin-invalid' } }
  if (url.origin !== QA_ORIGIN || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return { ok: false, reason: 'origin-not-staging' }
  }
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) return { ok: false, reason: 'origin-loopback' }
  return { ok: true, origin: url.origin }
}

function isRunID(value) {
  return typeof value === 'string' && RUN_ID.test(value)
}

function newRunID() {
  return crypto.randomBytes(16).toString('hex')
}

function mockCode(runID, entry, state) {
  if (!isRunID(runID) || !ENTRIES.includes(entry) || typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) {
    throw new Error('invalid synthetic code input')
  }
  return `${CODE_PREFIX}.${entry}.${runID}.${state}`
}

function maskEmail(value) {
  const text = String(value || '')
  const at = text.indexOf('@')
  return at < 1 ? MASKED : text.slice(0, 2) + MASKED + text.slice(at)
}

function syntheticEmail(runID, entry) {
  if (!isRunID(runID) || !ENTRIES.includes(entry)) throw new Error('invalid synthetic identity input')
  return `kod134-qa-${entry}-${runID}@example.invalid`
}

function couponFor(runID) {
  if (!isRunID(runID)) throw new Error('invalid run id')
  return ('QA-STG-KOD134-' + runID.slice(0, 12)).toUpperCase()
}

// A context owns one identity and exactly one attempt/consent submission.
// GETs are also bounded: application API, admin, mail and payment paths never pass.
function requestAllowed(request, origin, {runID, entry, courseID, budget}) {
  const url = new URL(request.url())
  if (url.origin !== origin || url.username || url.password) return false
  const method = request.method()
  const p = url.pathname
  if (method === 'GET') {
    if (p === '/auth/google/callback') {
      const state = url.searchParams.get('state')
      return /^[\w-]{43}$/.test(state || '') && url.searchParams.get('code') === mockCode(runID, entry, state)
    }
    return ['/login', '/learn', '/courses/masa-banishima', '/courses/masa-banishima/consent', '/courses/masa-banishima/welcome',
      ...[courseID, ...PROTECTED_COURSES].map(id => '/learn/' + id)].includes(p)
      || /^\/_next\/static\/[A-Za-z0-9_./%~-]+$/.test(p)
      || /^\/(?:assets|fonts)\/[A-Za-z0-9_./%~-]+$/.test(p)
      || /^\/courses\/masa-banishima\/[A-Za-z0-9_-]+\.(?:css|svg|png|jpg|webp|woff2)$/.test(p)
      || p === '/favicon.ico'
  }
  if (method !== 'POST') return false
  const raw = request.postData() || ''
  if (raw.length > 2048) return false
  if (p === '/auth/google/attempt') {
    if (raw !== '' || budget.attempts !== 0 || [...url.searchParams.keys()].some(k => k !== 'next')) return false
    const next = url.searchParams.get('next')
    if (next && !['/learn', '/courses/masa-banishima/consent'].includes(next)) return false
    budget.attempts++
    return true
  }
  if (p !== '/courses/masa-banishima/consent/submit' || url.search || budget.consents !== 0 || !budget.allowConsent) return false
  const data = new URLSearchParams(raw)
  const expected = {email: syntheticEmail(runID, entry), firstName: 'QA', lastName: 'Learner', safety: 'on', scholarshipCode: couponFor(runID)}
  if ([...data.keys()].some(k => ![...Object.keys(expected), 'phone'].includes(k))) return false
  if (Object.entries(expected).some(([k,v]) => data.getAll(k).length !== 1 || data.get(k) !== v)) return false
  if (data.getAll('phone').length > 1 || (data.get('phone') || '') !== '') return false
  budget.consents++
  return true
}

async function installNetworkGuard(context, origin, onAuthorize, policy) {
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === origin && requestAllowed(request, origin, policy)) return route.continue()
    if (url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') {
      onAuthorize(url)
      return route.abort()
    }
    return route.abort()
  })
}

async function addIdentityMasks(page) {
  // Overlay opaque boxes over every email-looking text run and filled form
  // control, so a screenshot cannot leak a synthetic address or typed value.
  await page.evaluate(() => {
    const email = /[^\s@]+@[^\s@]+/
    const boxes = []
    const push = rect => {
      if (rect.width > 0 && rect.height > 0) boxes.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
    }
    for (const element of document.querySelectorAll('input, textarea, select')) {
      if (element.value) push(element.getBoundingClientRect())
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      if (!email.test(walker.currentNode.nodeValue || '')) continue
      const parent = walker.currentNode.parentElement
      if (parent) push(parent.getBoundingClientRect())
    }
    for (const box of boxes) {
      const mask = document.createElement('div')
      mask.dataset.qaMask = '1'
      Object.assign(mask.style, {
        position: 'fixed', zIndex: '2147483647', background: '#000', pointerEvents: 'none',
        left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px',
      })
      document.body.appendChild(mask)
    }
  })
}

async function removeIdentityMasks(page) {
  await page.evaluate(() => { for (const mask of document.querySelectorAll('[data-qa-mask]')) mask.remove() })
}

async function screenshot(page, outDir, name, {fullPage = true} = {}) {
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
  await addIdentityMasks(page)
  try {
    fs.mkdirSync(outDir, { recursive: true })
    await page.screenshot({ path: path.join(outDir, name), fullPage })
  } finally {
    await removeIdentityMasks(page)
  }
}

// Per-sign-in interception holder. The network guard records the intercepted
// authorize URL here; signIn takes (and clears) it, so a URL captured for one
// sign-in can never be reused by the next.
function authorizeCapture() {
  let url = null
  return {
    set(value) { url = value },
    take() { const value = url; url = null; return value },
  }
}

async function signIn(page, { origin, entry, runID, capture }) {
  if (!capture) throw new Error('authorization capture is required')
  // Start clean: never reuse an interception from an earlier sign-in.
  capture.take()
  await page.goto(origin + (entry === 'login' ? '/login' : '/courses/masa-banishima'), { waitUntil: 'domcontentloaded', timeout: 30000 })
  if (entry === 'course') {
    await page.locator('a.save-spot').first().click({ timeout: 15000 })
    await page.waitForURL(url => url.pathname === '/login', { timeout: 15000 })
  }
  await page.locator('form[action^="/auth/google/attempt"] button').click({ timeout: 15000, noWaitAfter: true })
  let authorize = null
  for (let attempt = 0; attempt < 100 && !authorize; attempt++) {
    authorize = capture.take()
    if (!authorize) await new Promise(resolve => setTimeout(resolve, 100))
  }
  if (!authorize) throw new Error('Google authorization was not intercepted')
  if (authorize.searchParams.get('redirect_uri') !== origin + '/auth/google/callback') throw new Error('unexpected callback origin')
  const state = authorize.searchParams.get('state')
  if (!state) throw new Error('missing attempt state')
  await page.goto(origin + '/auth/google/callback?' + new URLSearchParams({ state, code: mockCode(runID, entry, state) }), { waitUntil: 'domcontentloaded', timeout: 30000 })
}

async function submitConsent(page, { origin, runID, email }) {
  await page.waitForURL(url => url.pathname === '/courses/masa-banishima/consent', { timeout: 30000 })
  const prefill = await page.locator('input[name="email"]').inputValue()
  if (prefill.toLowerCase() !== email.toLowerCase()) throw new Error('consent email is not the derived QA identity')
  await page.locator('input[name="safety"]').check()
  await page.locator('input[name="firstName"]').fill('QA')
  await page.locator('input[name="lastName"]').fill('Learner')
  await page.locator('input[name="scholarshipCode"]').fill(couponFor(runID))
  // Owned coupon makes the price zero; opt out of marketing explicitly.
  if (await page.locator('input[name="marketing"]').isChecked()) await page.locator('input[name="marketing"]').uncheck()
  await Promise.all([
    page.waitForURL(url => !url.pathname.endsWith('/consent'), { timeout: 30000 }),
    page.locator('form button[type="submit"], form input[type="submit"]').first().click({ timeout: 15000 }),
  ])
  if (new URL(page.url()).origin !== origin) throw new Error('consent left the staging origin')
}

async function assertProtectedDenied(page, origin) {
  for (const course of PROTECTED_COURSES) {
    const response = await page.goto(`${origin}/learn/${course}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
    const status = response ? response.status() : 0
    if (status === 200 && new URL(page.url()).pathname === `/learn/${course}`) {
      throw new Error('protected course ' + course + ' was readable')
    }
  }
}

/**
 * Run both fresh entries, then repeat the first identity.
 * Returns counts only; no identity or page text leaves this function.
 */
async function runGoogleRegistrationCase(options) {
  const originCheck = checkQaOrigin(options.origin)
  if (!originCheck.ok) return { ok: false, reason: originCheck.reason }
  if (options.target !== 'staging') return { ok: false, reason: 'target-must-be-staging' }
  const origin = originCheck.origin
  const runID = options.runID || newRunID()
  if (!isRunID(runID)) return { ok: false, reason: 'run-id-invalid' }
  const outDir = options.outDir
  if (!outDir || !path.isAbsolute(String(outDir))) return { ok: false, reason: 'out-dir-must-be-absolute' }
  const courseID = Number(options.courseID)
  if (!Number.isSafeInteger(courseID) || courseID < 1 || PROTECTED_COURSES.includes(courseID)) return { ok: false, reason: 'course-id-invalid' }
  const browser = options.browser
  if (!browser) return { ok: false, reason: 'browser-required' }
  const counts = { entries: 0, callbacks: 0, consentSubmissions: 0, repeatSignIns: 0, screenshots: 0, protectedDenied: 0 }
  try {
    for (const entry of ENTRIES) {
      const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
      try {
        const capture = authorizeCapture()
        await installNetworkGuard(context, origin, url => capture.set(url), {runID, entry, courseID, budget: {attempts: 0, consents: 0, allowConsent: true}})
        const page = await context.newPage()
        // Absent before login: no learner session cookie is present yet.
        const cookies = await context.cookies(origin)
        if (cookies.some(cookie => cookie.name.includes('google-session'))) throw new Error('unexpected pre-existing session')
        await signIn(page, { origin, entry, runID, capture })
        counts.callbacks++
        const email = syntheticEmail(runID, entry)
        await submitConsent(page, { origin, runID, email })
        counts.consentSubmissions++
        await page.setViewportSize({ width: 390, height: 900 })
        await screenshot(page, outDir, `${entry}-390.png`)
        await page.setViewportSize({ width: 1280, height: 900 })
        await screenshot(page, outDir, `${entry}-1280.png`)
        counts.screenshots += 2
        counts.entries++
      } finally { await context.close() }
    }
    // Repeat the first, now-existing learner: same account, no new capture.
    const repeat = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
    try {
      const capture = authorizeCapture()
      await installNetworkGuard(repeat, origin, url => capture.set(url), {runID, entry: 'login', courseID, budget: {attempts: 0, consents: 0, allowConsent: false}})
      const page = await repeat.newPage()
      await signIn(page, { origin, entry: 'login', runID, capture })
      counts.callbacks++
      await page.waitForURL(url => url.pathname.startsWith('/learn'), { timeout: 30000 })
      counts.repeatSignIns++
      await assertProtectedDenied(page, origin)
      counts.protectedDenied = PROTECTED_COURSES.length
    } finally { await repeat.close() }
    return { ok: true, runID, counts, protectedUser: PROTECTED_USER }
  } catch {
    return { ok: false, reason: 'browser-case-failed', counts }
  }
}

module.exports = {
  QA_ORIGIN, SERVICE_ID, ENTRIES, PROTECTED_COURSES, PROTECTED_USER,
  requestAllowed, checkQaOrigin, isRunID, newRunID, mockCode, maskEmail, syntheticEmail, couponFor,
  runGoogleRegistrationCase, authorizeCapture, screenshot,
}
