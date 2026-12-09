'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
// Q3 — standalone, isolated E2E for the editable learner display name on /account.
// THIS MODULE MUTATES DATA. It runs ONLY with Q3_ONLY=account-name,
// Q3_DISPOSABLE_LOCAL=1 and an http loopback BASE_URL (never staging/prod).
// It is never required by post-deploy-qa.cjs and never changes the default runner.

const fs = require('node:fs')
const path = require('node:path')

const MODE = 'account-name'
const ALLOWED_POST_PATHS = new Set(['/auth/test-login', '/account/name'])
const THEME_STORAGE_KEY = 'tdspace-preview-theme'
const THEME_COOKIE_NAME = 'tdspace-theme'
const NAME_CARD = '[data-testid="account-name-card"]'
const VALUE = '[data-testid="account-name-value"]'
const EDIT = '[data-testid="account-name-edit"]'
const INPUT = '#account-name-input'
const LABEL = 'label[for="account-name-input"]'
const OUTLINE = '.MuiOutlinedInput-notchedOutline'
const SAVE = '[data-testid="account-name-save"]'
const CANCEL = '[data-testid="account-name-cancel"]'
const FEEDBACK = '[data-testid="account-name-feedback"]'
const EMAIL_VALUE = '[data-testid="account-email-value"]'
const API_TIMEOUT_MS = 15000
const GEOMETRY_TOLERANCE_PX = 0.5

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

/** A missing, non-numeric or degenerate rect is a failure, never a pass. */
function validBox(box) {
  if (!box || typeof box !== 'object') return false
  return ['top', 'right', 'bottom', 'left'].every(key =>
    typeof box[key] === 'number' && Number.isFinite(box[key]))
    && box.right > box.left && box.bottom > box.top
}

/**
 * Pure geometry helper for the name editor's label. The visible top border of
 * an outlined MUI field is the notched-outline fieldset, NOT the inner input
 * element: its `top` is the line a floating label used to cross. Failure is
 * horizontal overlap with that fieldset combined with a vertical crossing of
 * its top line. Sub-pixel tolerance absorbs fractional layout values.
 */
function labelClearsBorder(label, outline, tolerance = GEOMETRY_TOLERANCE_PX) {
  if (!Number.isFinite(tolerance) || tolerance < 0) return false
  if (!validBox(label) || !validBox(outline)) return false
  const overlapsX = label.right > outline.left + tolerance && label.left < outline.right - tolerance
  const crossesTopLine = label.bottom > outline.top + tolerance
  return !(overlapsX && crossesTopLine)
}

/** Measure in the browser once per edit session and record a QA step. */
async function checkLabelClearOfBorder(page, viewportLabel, theme) {
  const boxes = await page.evaluate(([labelSelector, inputSelector, outlineSelector]) => {
    const label = document.querySelector(labelSelector)
    const input = document.querySelector(inputSelector)
    const root = input ? input.closest('.MuiOutlinedInput-root') : null
    const outline = root ? root.querySelector(outlineSelector) : null
    if (!label || !outline) return null
    const box = element => {
      const rect = element.getBoundingClientRect()
      return { top: rect.top, right: rect.right, bottom: rect.bottom, left: rect.left }
    }
    return { label: box(label), outline: box(outline) }
  }, [LABEL, INPUT, OUTLINE])
  const clear = boxes ? labelClearsBorder(boxes.label, boxes.outline) : false
  const labelBottom = boxes ? boxes.label.bottom.toFixed(1) : '-'
  const outlineTop = boxes ? boxes.outline.top.toFixed(1) : '-'
  record({ step: 'label-clear-of-border', viewport: viewportLabel, theme, ok: clear,
    detail: `label-bottom=${labelBottom}px outline-top=${outlineTop}px tolerance=${GEOMETRY_TOLERANCE_PX}px` +
      (clear ? '' : ' (overlap or missing geometry)') })
  return clear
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

function checkPreconditions(env) {
  const rawBase = String(env.BASE_URL || '').trim()
  const dir = String(env.OUT_DIR || '').trim()
  const email = String(env.Q3_TEST_EMAIL || '').trim()
  const password = String(env.Q3_TEST_PASSWORD || '')
  const invalid = []
  if (env.Q3_DISPOSABLE_LOCAL !== '1') invalid.push('Q3_DISPOSABLE_LOCAL must be exactly 1')
  if (!isLoopbackHttp(rawBase)) invalid.push('BASE_URL must be an http loopback (localhost or 127.0.0.1)')
  if (!dir) invalid.push('OUT_DIR is required')
  if (!email || !password) invalid.push('Q3_TEST_EMAIL and Q3_TEST_PASSWORD are required')
  if (env.Q3_INJECT_POST_SAVE_FAILURE && env.Q3_DISPOSABLE_LOCAL !== '1') {
    invalid.push('Q3_INJECT_POST_SAVE_FAILURE is only allowed with Q3_DISPOSABLE_LOCAL=1')
  }
  const baseUrl = isLoopbackHttp(rawBase) ? normaliseBase(rawBase) : null
  return {
    invalid, baseUrl, origin: baseUrl, outDir: dir, email, password,
    injectFailure: env.Q3_DISPOSABLE_LOCAL === '1' && env.Q3_INJECT_POST_SAVE_FAILURE === '1',
  }
}

function setOutDir(dir) {
  outDir = String(dir || '').trim() || null
}

function writeReport() {
  if (!outDir) return
  fs.mkdirSync(outDir, { recursive: true }) // safe even when OUT_DIR is brand new
  report.finishedAt = new Date().toISOString()
  sanitizer.writeJsonFile(path.join(outDir, 'q3-account-name-report.json'), report)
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

/**
 * CENTRAL allowlist for APIRequestContext.fetch calls and Node fetch.
 * ctx.route does not intercept either, and both follow redirects by default:
 * a loopback 302/307 could otherwise send a request to a foreign origin or to
 * an unlisted mutation path. Every API call goes through this check, and every
 * caller also sets maxRedirects: 0 / redirect: 'manual' so no redirect is ever
 * followed. Only the disposable-local origin and the two local POST paths pass.
 */
function assertApiAllowed(method, rawUrl, origin) {
  let url
  try { url = new URL(rawUrl) } catch { throw new Error('api-url-invalid') }
  if (!isLoopbackHttp(url.href)) throw new Error('api-origin-not-loopback')
  if (origin && url.origin !== origin) throw new Error('api-origin-mismatch')
  const verb = String(method).toUpperCase()
  if (verb !== 'POST' || !ALLOWED_POST_PATHS.has(url.pathname)) throw new Error('api-method-or-path-not-allowed')
  if (url.search || url.hash) throw new Error('api-query-or-hash-not-allowed')
  return url
}

async function apiPost(ctx, url, origin, data, { headers = {}, originHeader = origin } = {}) {
  assertApiAllowed('POST', url, origin)
  return ctx.request.post(url, {
    headers: { Origin: originHeader, 'Content-Type': 'application/json', ...headers },
    data,
    maxRedirects: 0,
    timeout: API_TIMEOUT_MS,
  })
}

async function fetchPostNoOrigin(baseUrl, origin, data, cookieHeader) {
  const url = `${baseUrl}/account/name`
  assertApiAllowed('POST', url, origin)
  // Node fetch is not covered by ctx.route; manual redirects plus the central
  // allowlist guarantee that a loopback redirect can never reach a destination.
  return fetch(url, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
    body: JSON.stringify(data),
  })
}

/** All normal callers pass a string; strings are wrapped exactly once as { name }. */
function normaliseNameBody(input) {
  return typeof input === 'string' ? { name: input } : input
}

async function postName(ctx, baseUrl, origin, input) {
  const response = await apiPost(ctx, `${baseUrl}/account/name`, origin, normaliseNameBody(input))
  return response.status()
}

async function restoreName(ctx, baseUrl, origin, originalName) {
  const status = await postName(ctx, baseUrl, origin, originalName)
  if (status !== 200) throw new Error(`restore-status-${status}`)
  return status
}

function maybeInjectFailure(env) {
  // Only meaningful inside the existing disposable-local guard.
  if (env.Q3_DISPOSABLE_LOCAL !== '1') return false
  if (env.Q3_INJECT_POST_SAVE_FAILURE === '1') throw new Error('Q3_INJECT_POST_SAVE_FAILURE')
  return false
}

/** Playwright rejects a cookie that has both a path and a url. */
function themeCookie(baseUrl, scheme) {
  return [{ name: THEME_COOKIE_NAME, value: scheme, url: baseUrl }]
}

async function installGuard(ctx, origin) {
  await ctx.route('**/*', async route => {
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
    const allowed = ['GET', 'HEAD', 'OPTIONS'].includes(method)
      || (method === 'POST' && ALLOWED_POST_PATHS.has(url.pathname))
    if (!allowed) {
      report.blocked.push({ method, path: url.pathname, reason: 'method-not-allowed' })
      return route.abort()
    }
    // route.continue() can follow redirects without routing the destination.
    // Fetch once, without redirects, and never deliver a redirect to the browser.
    let response
    try {
      response = await route.fetch({ maxRedirects: 0, timeout: API_TIMEOUT_MS })
      if (response.status() >= 300 && response.status() < 400) {
        report.blocked.push({ method, path: url.pathname, reason: 'redirect-refused' })
        return await route.abort()
      }
      await route.fulfill({ response })
    } catch {
      report.blocked.push({ method, path: url.pathname, reason: 'request-failed' })
      await route.abort().catch(() => {})
    } finally {
      if (response) await response.dispose()
    }
  })
}

async function exactText(page, selector, expected, timeout = 15000) {
  await page.waitForFunction(([sel, value]) => {
    const el = document.querySelector(sel)
    return !!el && (el.textContent || '').trim() === value
  }, [selector, expected], { timeout })
}

async function emailMasks(page) {
  const masks = []
  for (const selector of [EMAIL_VALUE, '[dir="ltr"]']) {
    const locator = page.locator(selector).filter({ hasText: '@' })
    const count = await locator.count().catch(() => 0)
    for (let index = 0; index < count; index += 1) masks.push(locator.nth(index))
  }
  return masks
}

async function shot(page, dir, name, tag, { fullPage = true } = {}) {
  const file = path.join(dir, `q3-account-name-${name}-${tag}.png`)
  await page.screenshot({ path: file, mask: await emailMasks(page), maskColor: '#000000', fullPage })
  return path.basename(file)
}

async function verifyNavName(page, width, expected, record, tag, state) {
  if (width === 390) {
    await page.locator('#learner-mobile-nav-trigger').click()
    await page.waitForFunction(name => {
      const el = document.getElementById('learner-mobile-nav-name')
      return !!el && (el.textContent || '').trim() === name
    }, expected, { timeout: 15000 })
    // Let the drawer animation settle before a comparable screenshot.
    await page.waitForTimeout(250)
    record({ step: `mobile-drawer-name-${state}`, viewport: String(width), theme: tag, ok: true,
      detail: 'synthetic name in drawer', shot: await shot(page, outDir, `drawer-${state}`, `${tag}-${width}`) })
    await page.keyboard.press('Escape')
    await page.waitForSelector('#learner-mobile-nav', { state: 'hidden', timeout: 10000 }).catch(() => {})
    return
  }
  await page.locator('button[aria-label="תפריט חשבון"]').click()
  await page.waitForFunction(name => Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"]'))
    .some(el => (el.textContent || '').trim() === name), expected, { timeout: 15000 })
  await page.waitForTimeout(250)
  record({ step: `header-name-${state}`, viewport: String(width), theme: tag, ok: true,
    detail: 'synthetic name in desktop account menu', shot: await shot(page, outDir, `menu-${state}`, `${tag}-${width}`) })
  await page.keyboard.press('Escape')
}

async function restoreOriginal({ ctx, baseUrl, origin, originalName, page, viewportLabel, theme }) {
  if (originalName === null || !ctx) {
    record({ step: 'restore-original', viewport: viewportLabel, theme, ok: true,
      detail: 'not applicable: no name was read or mutated' })
    return
  }
  try {
    await restoreName(ctx, baseUrl, origin, originalName)
    const verifyPage = page && !page.isClosed() ? page : await ctx.newPage()
    const opened = await verifyPage.goto(`${baseUrl}/account`, { waitUntil: 'load', timeout: 90000 })
    if (!opened || opened.status() !== 200) throw new Error('restore-page-unavailable')
    await exactText(verifyPage, VALUE, originalName)
    record({ step: 'restore-original', viewport: viewportLabel, theme, ok: true,
      detail: 'original name restored and verified on reload',
      shot: await shot(verifyPage, outDir, 'restored', `${theme}-${viewportLabel}`) })
    if (verifyPage !== page) await verifyPage.close().catch(() => {})
  } catch (error) {
    record({ step: 'restore-original', viewport: viewportLabel, theme, ok: false,
      detail: `RESTORE FAILED: ${String(error && error.message ? error.message : error).slice(0, 160)}` })
  }
}

async function runCombo({ browser, baseUrl, origin, email, password, viewport, scheme, injectFailure }) {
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
    await ctx.addCookies(themeCookie(baseUrl, scheme))
    await ctx.addInitScript(choice => {
      try { localStorage.setItem(THEME_STORAGE_KEY, choice) } catch {}
    }, scheme)
    await installGuard(ctx, origin)

    const login = await apiPost(ctx, `${baseUrl}/auth/test-login`, origin, { email, password })
    record({ step: 'test-login', viewport: viewportLabel, theme: scheme, ok: login.status() === 200,
      detail: `status=${login.status()}` })
    if (login.status() !== 200) throw new Error('login-refused')

    page = await ctx.newPage()
    const navigation = await page.goto(`${baseUrl}/account`, { waitUntil: 'load', timeout: 90000 })
    if (!navigation || navigation.status() !== 200) throw new Error(`account-status=${navigation ? navigation.status() : 'none'}`)
    await page.waitForSelector(NAME_CARD, { timeout: 30000 })
    if (await page.locator(EDIT).count() !== 1) throw new Error('edit-control-missing')
    record({ step: 'edit-control-present', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'single edit control in name card' })

    // Read the exact stored value from the prefilled input, then leave the form.
    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible', timeout: 15000 })
    originalName = await page.locator(INPUT).inputValue()
    await page.locator(CANCEL).click()
    await page.waitForSelector(VALUE, { state: 'visible' })
    if (Array.from(originalName.trim()).length === 0) throw new Error('original-name-empty-cannot-restore')
    // No-op preflight through the same endpoint proves it can restore this value.
    const preflight = await postName(ctx, baseUrl, origin, originalName)
    record({ step: 'restore-preflight', viewport: viewportLabel, theme: scheme, ok: preflight === 200,
      detail: `status=${preflight}` })
    if (preflight !== 200) throw new Error('restore-preflight-unavailable')

    record({ step: 'account-view', viewport: viewportLabel, theme: scheme, ok: true,
      shot: await shot(page, outDir, 'view', tag) })

    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible' })
    const inputFocused = await page.evaluate(sel => document.activeElement && document.activeElement.matches(sel), INPUT)
    record({ step: 'edit-focus', viewport: viewportLabel, theme: scheme, ok: inputFocused === true,
      detail: `input-focused=${inputFocused}` })
    if (!inputFocused) throw new Error('edit-focus-missing')
    const prefilled = await page.locator(INPUT).inputValue()
    if (prefilled !== originalName) throw new Error('prefill-mismatch')
    record({ step: 'edit-prefilled', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'input matches stored name' })
    // Regression: the label must sit above the outlined input's top border.
    // Recorded as a step, never thrown, so screenshots and restoration proceed.
    await checkLabelClearOfBorder(page, viewportLabel, scheme)
    record({ step: 'account-edit', viewport: viewportLabel, theme: scheme, ok: true,
      shot: await shot(page, outDir, 'edit', tag) })

    // Save the synthetic Hebrew/Latin name and verify account + navigation.
    await page.locator(INPUT).fill(synthetic)
    await page.locator(SAVE).click()
    await exactText(page, VALUE, synthetic)
    record({ step: 'saved-account', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'account shows synthetic name without reload',
      shot: await shot(page, outDir, 'saved', tag) })

    // Focus must be checked BEFORE opening navigation: drawer/menu dismissal
    // legitimately returns focus to its own trigger.
    await page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('data-testid') === 'account-name-edit',
      null, { timeout: 10000 })
    record({ step: 'focus-after-save', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'focus returned to edit control' })

    maybeInjectFailure({ Q3_DISPOSABLE_LOCAL: '1', Q3_INJECT_POST_SAVE_FAILURE: injectFailure ? '1' : '' })
    await verifyNavName(page, width, synthetic, record, scheme, 'saved')

    await page.reload({ waitUntil: 'load', timeout: 90000 })
    await exactText(page, VALUE, synthetic)
    record({ step: 'persisted-after-reload', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'account shows synthetic name after reload' })
    await verifyNavName(page, width, synthetic, record, scheme, 'reloaded')

    // Cancel must not write.
    await page.locator(EDIT).click()
    await page.waitForSelector(INPUT, { state: 'visible' })
    if (await page.locator(INPUT).inputValue() !== synthetic) throw new Error('saved-name-prefill-mismatch')
    record({ step: 'saved-name-prefilled', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'reopened editor uses the persisted server name' })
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
    record({ step: 'invalid-ui-error', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'aria-live feedback shown', shot: await shot(page, outDir, 'error', tag) })
    await page.locator(CANCEL).click()
    await exactText(page, VALUE, synthetic)

    const rejected = await postName(ctx, baseUrl, origin, invalidName)
    record({ step: 'direct-invalid-post', viewport: viewportLabel, theme: scheme, ok: rejected === 400,
      detail: `status=${rejected}` })
    if (rejected !== 400) throw new Error('invalid-post-accepted')

    const injected = await postName(ctx, baseUrl, origin, { name: cancelled, email: 'synthetic@example.invalid' })
    record({ step: 'email-injection-refused', viewport: viewportLabel, theme: scheme, ok: injected === 400,
      detail: `status=${injected}` })
    if (injected !== 400) throw new Error('email-injection-accepted')

    const unauthCtx = await browser.newContext({ serviceWorkers: 'block' })
    try {
      await installGuard(unauthCtx, origin)
      const unauth = await apiPost(unauthCtx, `${baseUrl}/account/name`, origin, { name: synthetic })
      record({ step: 'unauthenticated-refused', viewport: viewportLabel, theme: scheme,
        ok: unauth.status() === 401, detail: `status=${unauth.status()}` })
      if (unauth.status() !== 401) throw new Error('unauthenticated-write')
    } finally {
      await unauthCtx.close().catch(() => {})
    }

    const badOrigin = await apiPost(ctx, `${baseUrl}/account/name`, origin, { name: synthetic },
      { originHeader: 'https://evil.example' })
    record({ step: 'bad-csrf-refused', viewport: viewportLabel, theme: scheme, ok: badOrigin.status() === 403,
      detail: `status=${badOrigin.status()}` })
    if (badOrigin.status() !== 403) throw new Error('bad-csrf-write')

    const cookies = await ctx.cookies(baseUrl)
    const cookie = cookies.map(item => `${item.name}=${item.value}`).join('; ')
    const noOrigin = await fetchPostNoOrigin(baseUrl, origin, { name: synthetic }, cookie)
    record({ step: 'no-origin-refused', viewport: viewportLabel, theme: scheme, ok: noOrigin.status === 403,
      detail: `status=${noOrigin.status}` })
    if (noOrigin.status !== 403) throw new Error('no-origin-write')

    await page.reload({ waitUntil: 'load', timeout: 90000 })
    await exactText(page, VALUE, synthetic)
    record({ step: 'storage-unchanged-after-invalid', viewport: viewportLabel, theme: scheme, ok: true,
      detail: 'stored name unchanged' })
  } catch (error) {
    record({ step: 'combo-error', viewport: viewportLabel, theme: scheme, ok: false,
      detail: String(error && error.message ? error.message : error).slice(0, 200) })
  } finally {
    await restoreOriginal({ ctx, baseUrl, origin, originalName, page, viewportLabel, theme: scheme })
    if (page) await page.close().catch(() => {})
    if (ctx) await ctx.close().catch(() => {})
  }
}

async function main() {
  if (String(process.env.Q3_ONLY || '').trim() !== MODE) {
    note('skipped: Q3_ONLY is not account-name; no browser launched, no mutation')
    report.ok = true
    setOutDir(process.env.OUT_DIR)
    writeReport()
    return
  }

  const config = checkPreconditions(process.env)
  setOutDir(config.outDir)
  if (config.invalid.length) {
    for (const reason of config.invalid) record({ step: 'precondition', ok: false, detail: reason })
    writeReport()
    process.exitCode = 2
    return
  }

  const { baseUrl, origin, email, password, injectFailure } = config
  report.baseUrl = baseUrl
  fs.mkdirSync(config.outDir, { recursive: true })

  let browser = null
  try {
    const { chromium } = requirePlaywright()
    // Own browser instance: never connectOverCDP and never touch Chrome ports 9222/9223.
    browser = await chromium.launch({ headless: true })
    note('isolated Playwright browser; service workers blocked; API redirects disabled; remote origins and unlisted POSTs aborted')
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      for (const scheme of ['light', 'dark']) {
        await runCombo({ browser, baseUrl, origin, email, password, viewport, scheme, injectFailure })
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

const helpers = {
  MODE, report, checkPreconditions, isLoopbackHttp, normaliseBase, setOutDir, writeReport,
  assertApiAllowed, apiPost, fetchPostNoOrigin, normaliseNameBody, postName, restoreName,
  maybeInjectFailure, themeCookie, installGuard, record, note, restoreOriginal,
  GEOMETRY_TOLERANCE_PX, validBox, labelClearsBorder, checkLabelClearOfBorder,
}
module.exports = helpers

if (require.main === module) void main()
