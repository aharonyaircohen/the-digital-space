// Q3 — standalone, isolated E2E for the editable learner display name on /account.
// THIS MODULE MUTATES DATA. It runs ONLY with Q3_ONLY=account-name,
// Q3_DISPOSABLE_LOCAL=1 and an http loopback BASE_URL (never staging/prod).
// It is never required by post-deploy-qa.cjs and never changes the default runner.
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const MODE = 'account-name'
const ALLOWED_POST_PATHS = new Set(['/auth/test-login', '/account/name'])
const THEME_STORAGE_KEY = 'tdspace-preview-theme'
const THEME_COOKIE_NAME = 'tdspace-theme'
const NAME_CARD = '[data-testid="account-name-card"]'
const VALUE = '[data-testid="account-name-value"]'
const EDIT = '[data-testid="account-name-edit"]'
const INPUT = '[data-testid="account-name-input"]'
const SAVE = '[data-testid="account-name-save"]'
const CANCEL = '[data-testid="account-name-cancel"]'
const FEEDBACK = '[data-testid="account-name-feedback"]'
const EMAIL_VALUE = '[data-testid="account-email-value"]'

const report = {
  mode: MODE,
  startedAt: new Date().toISOString(),
  baseUrl: null,
  steps: [],
  blocked: [],
  notes: [],
  ok: true,
}
let outDir = null

function note(message) {
  report.notes.push(String(message))
}

function record({ step, viewport = '-', theme = '-', ok, detail = '', shot = null }) {
  report.steps.push({
    step, viewport, theme, ok: Boolean(ok),
    detail: String(detail).slice(0, 400), shot,
  })
  if (!ok) report.ok = false
}

function safePath(rawUrl) {
  try { return new URL(rawUrl).pathname } catch { return '[invalid-url]' }
}

function isLoopbackHttp(raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:') return false
    if (url.username || url.password) return false
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  } catch {
    return false
  }
}

function normaliseBase(raw) {
  const url = new URL(raw)
  // Next's built server normalises request URLs to localhost. Normalise here too
  // so an explicit Origin always matches the server's expected origin.
  if (url.hostname === '127.0.0.1' || url.hostname === '[::1]') {
    return `http://localhost${url.port ? `:${url.port}` : ''}`
  }
  return url.origin
}

function writeReport() {
  if (!outDir) return
  report.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(outDir, 'q3-account-name-report.json'), JSON.stringify(report, null, 2) + '\n')
}

function requirePlaywright() {
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH) process.env.PLAYWRIGHT_BROWSERS_PATH = '/srv/ops/qa/browsers'
  try {
    return require('playwright')
  } catch {
    // Installed QA package path; NODE_PATH may be supplied by the wrapper.
    return require('/srv/ops/qa/node_modules/playwright')
  }
}

async function installGuard(ctx, origin) {
  await ctx.route('**/*', route => {
    const request = route.request()
    let url
    try { url = new URL(request.url()) } catch {
      report.blocked.push({ method: request.method(), path: '[invalid-url]' })
      return route.abort()
    }
    const method = String(request.method()).toUpperCase()
    if (url.origin !== origin) {
      report.blocked.push({ method, path: safePath(request.url()), reason: 'foreign-origin' })
      return route.abort()
    }
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return route.continue()
    if (method === 'POST' && ALLOWED_POST_PATHS.has(url.pathname)) return route.continue()
    report.blocked.push({ method, path: url.pathname, reason: 'method-not-allowed' })
    return route.abort()
  })
}

async function postName(ctx, baseUrl, origin, body) {
  const response = await ctx.request.post(`${baseUrl}/account/name`, {
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    data: body,
  })
  return response.status()
}

async function postWithoutOrigin(ctx, baseUrl, name) {
  const cookies = await ctx.cookies(baseUrl)
  const cookie = cookies.map(item => `${item.name}=${item.value}`).join('; ')
  const response = await fetch(`${baseUrl}/account/name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name }),
  })
  return response.status
}

async function exactText(page, selector, expected, timeout = 15000) {
  await page.waitForFunction(([sel, value]) => {
    const el = document.querySelector(sel)
    return !!el && (el.textContent || '').trim() === value
  }, [selector, expected], { timeout })
}

async function shot(page, outDir, name, tag) {
  const file = path.join(outDir, `q3-account-name-${name}-${tag}.png`)
  const masks = []
  if (await page.locator(EMAIL_VALUE).count() > 0) masks.push(page.locator(EMAIL_VALUE))
  await page.screenshot({ path: file, mask: masks, maskColor: '#000000' })
  return path.basename(file)
}

async function verifyNavName(page, width, expected, record, tag) {
  if (width === 390) {
    await page.locator('#learner-mobile-nav-trigger').click()
    await page.waitForFunction(name => {
      const el = document.getElementById('learner-mobile-nav-name')
      return !!el && (el.textContent || '').trim() === name
    }, expected, { timeout: 15000 })
    record({ step: 'mobile-drawer-name', viewport: String(width), theme: tag, ok: true, detail: 'synthetic name in drawer without reload' })
    await page.keyboard.press('Escape')
    await page.waitForSelector('#learner-mobile-nav', { state: 'hidden', timeout: 10000 }).catch(() => {})
    return
  }
  await page.locator('button[aria-label="תפריט חשבון"]').click()
  await page.waitForFunction(name => Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'))
    .some(el => (el.textContent || '').trim() === name), expected, { timeout: 15000 })
  record({ step: 'header-name', viewport: String(width), theme: tag, ok: true, detail: 'synthetic name in desktop header menu without reload' })
  await page.keyboard.press('Escape')
}

async function runCombo({ browser, baseUrl, origin, email, password, viewport, scheme }) {
  const width = viewport.width
  const tag = `${scheme}-${width}`
  const viewportLabel = String(width)
  const synthetic = `בדיקה qthree ${scheme === 'light' ? 'אור' : 'חשך'} ${width === 390 ? 'נייד' : 'שולחן'}`
  const cancelled = `מבוטל qthree ${scheme === 'light' ? 'אור' : 'חשך'} ${width === 390 ? 'נייד' : 'שולחן'}`
  const invalidName = '<b>שלום</b>'
  let originalName = null
  let page = null
  let ctx = null

  try {
    ctx = await browser.newContext({
      viewport: { width, height: viewport.height },
      locale: 'he-IL', colorScheme: scheme,
      isMobile: width === 390, hasTouch: width === 390,
      serviceWorkers: 'block',
    })
    // Persisted theme is set BEFORE the first navigation, in both stores.
    await ctx.addCookies([{ name: THEME_COOKIE_NAME, value: scheme, url: baseUrl, path: '/' }])
    await ctx.addInitScript(choice => {
      try { localStorage.setItem(THEME_STORAGE_KEY, choice) } catch {}
    }, scheme)
    await installGuard(ctx, origin)

    const login = await ctx.request.post(`${baseUrl}/auth/test-login`, {
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      data: { email, password },
    })
    record({ step: 'test-login', viewport: viewportLabel, theme: scheme, ok: login.status() === 200, detail: `status=${login.status()}` })
    if (login.status() !== 200) throw new Error('login-refused')

    page = await ctx.newPage()
    const navigation = await page.goto(`${baseUrl}/account`, { waitUntil: 'load', timeout: 90000 })
    if (!navigation || navigation.status() !== 200) throw new Error(`account-status=${navigation ? navigation.status() : 'none'}`)
    await page.waitForSelector(NAME_CARD, { timeout: 30000 })
    if (await page.locator(EDIT).count() !== 1) throw new Error('edit-control-missing')
    record({ step: 'edit-control-present', viewport: viewportLabel, theme: scheme, ok: true, detail: 'single edit control in name card' })

    // Read the exact stored value from the prefilled input, then leave the form.
    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible', timeout: 15000 })
    originalName = await page.locator(INPUT).inputValue()
    await page.locator(CANCEL).click()
    await page.waitForSelector(VALUE, { state: 'visible' })
    if (Array.from(originalName.trim()).length === 0) throw new Error('original-name-empty-cannot-restore')
    // No-op preflight: proves the same endpoint can restore this exact value.
    const preflight = await postName(ctx, baseUrl, origin, originalName)
    record({ step: 'restore-preflight', viewport: viewportLabel, theme: scheme, ok: preflight === 200, detail: `status=${preflight}` })
    if (preflight !== 200) throw new Error('restore-preflight-unavailable')

    record({ step: 'account-view', viewport: viewportLabel, theme: scheme, ok: true,
      shot: await shot(page, outDir, 'view', tag) })

    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible' })
    const inputFocused = await page.evaluate(sel => document.activeElement && document.activeElement.matches(sel), INPUT)
    record({ step: 'edit-focus', viewport: viewportLabel, theme: scheme, ok: inputFocused === true, detail: `input-focused=${inputFocused}` })
    if (!inputFocused) throw new Error('edit-focus-missing')
    const prefilled = await page.locator(INPUT).inputValue()
    if (prefilled !== originalName) throw new Error('prefill-mismatch')
    record({ step: 'edit-prefilled', viewport: viewportLabel, theme: scheme, ok: true, detail: 'input matches stored name' })
    record({ step: 'account-edit', viewport: viewportLabel, theme: scheme, ok: true,
      shot: await shot(page, outDir, 'edit', tag) })

    // Save the synthetic Hebrew/Latin name and verify ALL THREE surfaces.
    await page.locator(INPUT).fill(synthetic)
    await page.locator(SAVE).click()
    await exactText(page, VALUE, synthetic)
    record({ step: 'saved-account', viewport: viewportLabel, theme: scheme, ok: true, detail: 'account shows synthetic name without reload',
      shot: await shot(page, outDir, 'saved', tag) })
    await verifyNavName(page, width, synthetic, record, scheme)
    await page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('data-testid') === 'account-name-edit',
      null, { timeout: 10000 })
    record({ step: 'focus-after-save', viewport: viewportLabel, theme: scheme, ok: true, detail: 'focus returned to edit control' })

    await page.reload({ waitUntil: 'load', timeout: 90000 })
    await exactText(page, VALUE, synthetic)
    record({ step: 'persisted-after-reload', viewport: viewportLabel, theme: scheme, ok: true, detail: 'account shows synthetic name after reload' })

    // Cancel must not write.
    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible' })
    await page.locator(INPUT).fill(cancelled)
    await page.locator(CANCEL).click()
    await exactText(page, VALUE, synthetic)
    const focusAfterCancel = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'))
    record({ step: 'cancel-does-not-save', viewport: viewportLabel, theme: scheme,
      ok: focusAfterCancel === 'account-name-edit', detail: `focus=${focusAfterCancel || 'none'}` })
    if (focusAfterCancel !== 'account-name-edit') throw new Error('cancel-focus-missing')

    // Invalid input through the real UI, then an explicit POST for the case the
    // client blocks locally: the server must reject and leave storage unchanged.
    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible' })
    await page.locator(INPUT).fill(invalidName)
    await page.locator(SAVE).click()
    await page.waitForFunction(sel => {
      const el = document.querySelector(sel)
      return !!el && (el.textContent || '').trim().length > 0
    }, FEEDBACK, { timeout: 10000 })
    record({ step: 'invalid-ui-error', viewport: viewportLabel, theme: scheme, ok: true, detail: 'aria-live feedback shown',
      shot: await shot(page, outDir, 'error', tag) })
    await page.locator(CANCEL).click()
    await exactText(page, VALUE, synthetic)

    const rejected = await postName(ctx, baseUrl, origin, invalidName)
    record({ step: 'direct-invalid-post', viewport: viewportLabel, theme: scheme, ok: rejected === 400, detail: `status=${rejected}` })
    if (rejected !== 400) throw new Error('invalid-post-accepted')

    const injected = await postName(ctx, baseUrl, origin, { name: cancelled, email: 'synthetic@example.invalid' })
    record({ step: 'email-injection-refused', viewport: viewportLabel, theme: scheme, ok: injected === 400, detail: `status=${injected}` })
    if (injected !== 400) throw new Error('email-injection-accepted')

    const unauthCtx = await browser.newContext({ serviceWorkers: 'block' })
    try {
      await installGuard(unauthCtx, origin)
      const unauth = await unauthCtx.request.post(`${baseUrl}/account/name`, {
        headers: { Origin: origin, 'Content-Type': 'application/json' }, data: { name: synthetic },
      })
      record({ step: 'unauthenticated-refused', viewport: viewportLabel, theme: scheme, ok: unauth.status() === 401, detail: `status=${unauth.status()}` })
      if (unauth.status() !== 401) throw new Error('unauthenticated-write')
    } finally {
      await unauthCtx.close().catch(() => {})
    }

    const badOrigin = await ctx.request.post(`${baseUrl}/account/name`, {
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, data: { name: synthetic },
    })
    record({ step: 'bad-csrf-refused', viewport: viewportLabel, theme: scheme, ok: badOrigin.status() === 403, detail: `status=${badOrigin.status()}` })
    if (badOrigin.status() !== 403) throw new Error('bad-csrf-write')

    const noOrigin = await postWithoutOrigin(ctx, baseUrl, synthetic)
    record({ step: 'no-origin-refused', viewport: viewportLabel, theme: scheme, ok: noOrigin === 403, detail: `status=${noOrigin}` })
    if (noOrigin !== 403) throw new Error('no-origin-write')

    await page.reload({ waitUntil: 'load', timeout: 90000 })
    await exactText(page, VALUE, synthetic)
    record({ step: 'storage-unchanged-after-invalid', viewport: viewportLabel, theme: scheme, ok: true, detail: 'stored name unchanged' })
  } catch (error) {
    record({ step: 'combo-error', viewport: viewportLabel, theme: scheme, ok: false,
      detail: String(error && error.message ? error.message : error).slice(0, 200) })
  } finally {
    if (originalName !== null && ctx) {
      try {
        const restored = await postName(ctx, baseUrl, origin, originalName)
        if (restored !== 200) throw new Error(`status=${restored}`)
        const verifyPage = page && !page.isClosed() ? page : await ctx.newPage()
        const opened = await verifyPage.goto(`${baseUrl}/account`, { waitUntil: 'load', timeout: 90000 })
        if (!opened || opened.status() !== 200) throw new Error('restore-page-unavailable')
        await exactText(verifyPage, VALUE, originalName)
        record({ step: 'restore-original', viewport: viewportLabel, theme: scheme, ok: true,
          detail: 'original name restored and verified on reload',
          shot: await shot(verifyPage, outDir, 'restored', tag) })
        if (verifyPage !== page) await verifyPage.close().catch(() => {})
      } catch (error) {
        record({ step: 'restore-original', viewport: viewportLabel, theme: scheme, ok: false,
          detail: `RESTORE FAILED: ${String(error && error.message ? error.message : error).slice(0, 160)}` })
      }
    } else {
      record({ step: 'restore-original', viewport: viewportLabel, theme: scheme, ok: true,
        detail: 'not applicable: no name was read or mutated' })
    }
    if (page) await page.close().catch(() => {})
    if (ctx) await ctx.close().catch(() => {})
  }
}

async function main() {
  if (String(process.env.Q3_ONLY || '').trim() !== MODE) {
    note('skipped: Q3_ONLY is not account-name; no browser launched, no mutation')
    report.ok = true
    if (String(process.env.OUT_DIR || '').trim()) {
      outDir = String(process.env.OUT_DIR).trim()
      fs.mkdirSync(outDir, { recursive: true })
      writeReport()
    }
    return
  }

  outDir = String(process.env.OUT_DIR || '').trim()
  const rawBase = String(process.env.BASE_URL || '').trim()
  const email = String(process.env.Q3_TEST_EMAIL || '').trim()
  const password = String(process.env.Q3_TEST_PASSWORD || '')

  const invalid = []
  if (process.env.Q3_DISPOSABLE_LOCAL !== '1') invalid.push('Q3_DISPOSABLE_LOCAL must be exactly 1')
  if (!isLoopbackHttp(rawBase)) invalid.push('BASE_URL must be an http loopback (localhost or 127.0.0.1)')
  if (!outDir) invalid.push('OUT_DIR is required')
  if (!email || !password) invalid.push('Q3_TEST_EMAIL and Q3_TEST_PASSWORD are required')
  if (invalid.length) {
    for (const reason of invalid) record({ step: 'precondition', ok: false, detail: reason })
    writeReport()
    process.exitCode = 2
    return
  }

  const baseUrl = normaliseBase(rawBase)
  const origin = baseUrl
  report.baseUrl = baseUrl
  fs.mkdirSync(outDir, { recursive: true })

  let browser = null
  try {
    const { chromium } = requirePlaywright()
    // Own browser instance: never connectOverCDP and never touch Chrome ports 9222/9223.
    browser = await chromium.launch({ headless: true })
    note('isolated Playwright browser; service workers blocked; remote origins and unlisted POSTs aborted')
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      for (const scheme of ['light', 'dark']) {
        await runCombo({ browser, baseUrl, origin, email, password, viewport, scheme })
      }
    }
  } catch (error) {
    record({ step: 'runner-error', ok: false, detail: String(error && error.message ? error.message : error).slice(0, 200) })
  } finally {
    if (browser) await browser.close().catch(() => {})
    writeReport()
    process.exitCode = report.ok ? 0 : 2
  }
}

void main()
