#!/usr/bin/env node
/**
 * Browser proof for icon-only theme control (loopback only).
 * Env: THEME_BASE_URL/PROOF_BASE_URL (loopback), PLAYWRIGHT_CORE, PLAYWRIGHT_BROWSERS_PATH,
 * SCREENSHOT_DIR, CAPTURE_ONLY=1, THEME_TEST_EMAIL, THEME_TEST_PASSWORD, THEME_REQUIRE_AUTH=1,
 * THEME_AREAS=landing,challenge,consent,learn,account,account-drawer (optional filter).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function resolvePlaywright() {
  const explicit = process.env.PLAYWRIGHT_CORE
  if (explicit) return require(explicit)
  for (const name of ['playwright-core', 'playwright']) {
    try { return require(name) } catch {}
  }
  throw new Error('Playwright not found. Set PLAYWRIGHT_CORE=/srv/ops/qa/node_modules/playwright-core')
}

const { runThemeIconOnly, waitForThemeReady, clickMode, assertMode, GROUP, isLoopbackBaseUrl } = require('../ops/qa/theme-icon-only.cjs')

function loopbackBase(raw) {
  const u = new URL(raw)
  assert.ok(isLoopbackBaseUrl(raw), `Base URL must be loopback only, got ${u.origin}`)
  return u.origin
}

const base = loopbackBase(process.env.THEME_BASE_URL || process.env.PROOF_BASE_URL || 'http://127.0.0.1:3100')
const screenshotDir = process.env.SCREENSHOT_DIR || ''
if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true })
const captureOnly = process.env.CAPTURE_ONLY === '1'
const email = process.env.THEME_TEST_EMAIL || ''
const password = process.env.THEME_TEST_PASSWORD || ''
const requireAuth = process.env.THEME_REQUIRE_AUTH === '1' || (!!email && !!password)
const requestedAreas = (process.env.THEME_AREAS || '').split(',').map((s) => s.trim()).filter(Boolean)
const areaFilter = requestedAreas.length ? new Set(requestedAreas) : null
const ALL_AREAS = ['landing', 'challenge', 'consent', 'learn', 'account', 'account-drawer']
const enabledAreas = areaFilter ? ALL_AREAS.filter((a) => areaFilter.has(a)) : ALL_AREAS
const wantArea = (name) => enabledAreas.includes(name)

const widths = [390, 1280]
const schemes = ['light', 'dark']
const results = []
const consoleEvents = []
const pageErrors = []

function note(msg) { console.log(msg) }
function record(name, ok, detail = '') {
  results.push({ name, ok, detail })
  note(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) throw new Error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`)
}

async function installNetworkGuard(context, origin) {
  await context.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const method = req.method().toUpperCase()
    const sameOrigin = url.origin === origin
    if (!sameOrigin) return route.abort('blockedbyclient')
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return route.continue()
    if (method === 'POST' && url.pathname === '/api/users/login') return route.continue()
    return route.abort('blockedbyclient')
  })
}

function attachErrors(page, label) {
  page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) consoleEvents.push({ label, type: msg.type(), text: msg.text() }) })
  page.on('pageerror', err => pageErrors.push({ label, text: String(err && err.message || err) }))
  page.on('crash', () => pageErrors.push({ label, text: 'page crashed' }))
}

function badErrors(label) {
  const benign = /favicon|Failed to load resource|ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::ERR_ABORTED|chrome-extension/i
  const hydration = /hydrat|content does not match|did not match|Minified React error|Text content does not match|server rendered HTML/i
  const page = pageErrors.filter(e => e.label === label)
  const hyd = consoleEvents.filter(e => e.label === label && hydration.test(e.text || ''))
  const cons = consoleEvents.filter(e => e.label === label && !hydration.test(e.text || '') && !benign.test(e.text || ''))
  return { page, hyd, cons }
}

async function waitFontsAndControls(page, groupSelector = GROUP) {
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => { if (document.fonts?.ready) await document.fonts.ready })
  await waitForThemeReady(page, groupSelector)
}

async function measureRadios(page, groupSelector = GROUP) {
  return page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].filter((g) => {
      const r = g.getBoundingClientRect(); const s = getComputedStyle(g)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
    }).map((g, gi) => ({
      groupIndex: gi,
      radios: [...g.querySelectorAll('[role="radio"]')].map((r) => {
        const b = r.getBoundingClientRect()
        return { mode: r.getAttribute('data-theme-mode'), checked: r.getAttribute('aria-checked') === 'true', ariaLabel: r.getAttribute('aria-label'), title: r.getAttribute('title'), text: (r.textContent || '').trim(), x: b.x, y: b.y, width: b.width, height: b.height }
      }),
    }))
  }, groupSelector)
}

async function shotArea(page, area, width, scheme, groupSelector = GROUP) {
  if (!screenshotDir) return
  await waitFontsAndControls(page, groupSelector)
  const baseName = `${area}-${width}-${scheme}`
  await page.screenshot({ path: path.join(screenshotDir, `${baseName}.png`), fullPage: true })
  const group = page.locator(`${groupSelector}:visible`).first()
  const count = await group.count()
  if (count < 1) throw new Error(`shotArea ${baseName}: no visible group for ${groupSelector}`)
  await group.screenshot({ path: path.join(screenshotDir, `${baseName}-control.png`) })
}

async function goto(page, urlPath) {
  const res = await page.goto(base + urlPath, { waitUntil: 'domcontentloaded', timeout: 30000 })
  return { status: res?.status() ?? null, path: new URL(page.url()).pathname }
}

async function openLandingMobileMenuIfNeeded(page, width) {
  if (width !== 390) return
  const visibleGroup = await page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].some((g) => {
      const r = g.getBoundingClientRect()
      const s = getComputedStyle(g)
      if (!(r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none')) return false
      const radios = [...g.querySelectorAll('[role="radio"]')]
      return radios.length === 3
    })
  }, GROUP)
  if (visibleGroup) {
    await waitForThemeReady(page, GROUP)
    return
  }
  await page.waitForFunction((sel) => {
    const radios = [...document.querySelectorAll(sel)]
      .filter((g) => !g.closest('#mobile-nav-panel'))
      .flatMap((g) => [...g.querySelectorAll('[role="radio"]')])
    return radios.length === 3 && radios.every((radio) => !radio.disabled)
  }, GROUP, { timeout: 30000 })
  const btn = page.locator('button.hamburger:visible').first()
  await btn.waitFor({ state: 'visible', timeout: 10000 })
  const expanded = await btn.getAttribute('aria-expanded')
  if (expanded !== 'true') await btn.click()
  await page.locator('#mobile-nav-panel a:visible').first().waitFor({ state: 'visible', timeout: 10000 })
  await waitForThemeReady(page, GROUP)
}

async function openAccountDrawerIfNeeded(page) {
  const drawer = page.locator('#learner-mobile-nav')
  const radio = drawer.locator('[role="radio"]').first()
  if (await drawer.isVisible().catch(() => false)) {
    await radio.click({ trial: true })
    return
  }
  const btn = page.locator('button[aria-label="תפריט ניווט"]:visible').first()
  await btn.waitFor({ state: 'visible', timeout: 10000 })
  await btn.click()
  await drawer.waitFor({ state: 'visible', timeout: 10000 })
  await radio.click({ trial: true })
}

async function login(page) {
  assert.ok(email && password, 'THEME_TEST_EMAIL/THEME_TEST_PASSWORD required for authenticated evidence')
  const nav = await goto(page, '/login?next=/learn')
  assert.equal(nav.status, 200, `login page status ${nav.status}`)
  await page.fill('input[name=email], input[type=email]', email)
  await page.fill('input[name=password], input[type=password]', password)
  await page.click('button[type=submit]')
  await page.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 30000 })
}

const pw = resolvePlaywright()
const browser = await pw.chromium.launch({ headless: true })
let exitCode = 0

try {
  for (const scheme of schemes) {
    for (const width of widths) {
      const label = `${scheme}-${width}`
      const context = await browser.newContext({ colorScheme: scheme, viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'he-IL', serviceWorkers: 'block' })
      await installNetworkGuard(context, base)
      const page = await context.newPage()
      attachErrors(page, label)
      try {

        // Signed-out: /login (area landing)
        if (wantArea('landing')) {
          const nav = await goto(page, '/login')
          record(`${label} /login loads`, nav.status === 200 && nav.path === '/login', `status=${nav.status} path=${nav.path}`)
          await waitFontsAndControls(page)
          const measurements = await measureRadios(page)
          console.log(JSON.stringify({ area: 'landing', width, scheme, path: nav.path, measurements }))
          if (!captureOnly) {
            await runThemeIconOnly({ page })
            await clickMode(page, scheme)
            await assertMode(page, scheme, `${label} landing restore-scheme`)
          }
          await shotArea(page, 'landing', width, scheme)
        }

        // /courses/masa-banishima (area challenge) - open hamburger at 390 BEFORE waiting for control
        if (wantArea('challenge')) {
          const nav = await goto(page, '/courses/masa-banishima')
          const pathOk = nav.path === '/courses/masa-banishima'
          record(`${label} challenge path`, nav.status === 200 && pathOk, `status=${nav.status} path=${nav.path}`)
          await openLandingMobileMenuIfNeeded(page, width)
          await waitFontsAndControls(page)
          const measurements = await measureRadios(page)
          console.log(JSON.stringify({ area: 'challenge', width, scheme, path: nav.path, measurements }))
          if (!captureOnly) {
            await runThemeIconOnly({
              page,
              afterReload: async () => { await openLandingMobileMenuIfNeeded(page, width) },
            })
            await clickMode(page, scheme)
            await assertMode(page, scheme, `${label} challenge restore-scheme`)
          }
          await shotArea(page, 'challenge', width, scheme)
        }

        // /courses/masa-banishima/consent (area consent)
        if (wantArea('consent')) {
          const nav = await goto(page, '/courses/masa-banishima/consent')
          const pathOk = nav.path === '/courses/masa-banishima/consent'
          record(`${label} consent path`, nav.status === 200 && pathOk, `status=${nav.status} path=${nav.path}`)
          await openLandingMobileMenuIfNeeded(page, width)
          await waitFontsAndControls(page)
          const measurements = await measureRadios(page)
          console.log(JSON.stringify({ area: 'consent', width, scheme, path: nav.path, measurements }))
          if (!captureOnly) {
            await runThemeIconOnly({
              page,
              afterReload: async () => { await openLandingMobileMenuIfNeeded(page, width) },
            })
            await clickMode(page, scheme)
            await assertMode(page, scheme, `${label} consent restore-scheme`)
          }
          await shotArea(page, 'consent', width, scheme)
        }

        // Authenticated areas
        const needsAuth = ['learn', 'account', 'account-drawer'].some(wantArea)
        if (needsAuth && (email && password)) {
          await login(page)

          // /learn
          if (wantArea('learn')) {
            const nav = await goto(page, '/learn')
            record(`${label} /learn path`, nav.status === 200 && nav.path === '/learn', `status=${nav.status} path=${nav.path}`)
            await waitFontsAndControls(page)
            const measurements = await measureRadios(page)
            console.log(JSON.stringify({ area: 'learn', width, scheme, path: nav.path, measurements }))
            if (!captureOnly) {
              await runThemeIconOnly({ page })
              await clickMode(page, scheme)
              await assertMode(page, scheme, `${label} learn restore-scheme`)
            }
            await shotArea(page, 'learn', width, scheme)
          }

          // /account (header case) - do NOT open drawer in afterReload
          if (wantArea('account')) {
            const nav = await goto(page, '/account')
            record(`${label} /account path`, nav.status === 200 && nav.path === '/account', `status=${nav.status} path=${nav.path}`)
            await waitFontsAndControls(page)
            const measurements = await measureRadios(page)
            console.log(JSON.stringify({ area: 'account', width, scheme, path: nav.path, measurements }))
            if (!captureOnly) {
              await runThemeIconOnly({ page })
              await clickMode(page, scheme)
              await assertMode(page, scheme, `${label} account restore-scheme`)
            }
            await shotArea(page, 'account', width, scheme)
          }

          // Mobile account drawer (explicit drawer group)
          if (width === 390 && wantArea('account-drawer')) {
            const nav = await goto(page, '/account')
            record(`${label} drawer account path`, nav.status === 200 && nav.path === '/account', `status=${nav.status} path=${nav.path}`)
            await openAccountDrawerIfNeeded(page)
            await waitFontsAndControls(page, '#learner-mobile-nav [role="radiogroup"][aria-label="ערכת צבעים"]')
            const measurements = await measureRadios(page, '#learner-mobile-nav [role="radiogroup"][aria-label="ערכת צבעים"]')
            console.log(JSON.stringify({ area: 'account-drawer', width, scheme, path: nav.path, measurements }))
            if (!captureOnly) {
              await runThemeIconOnly({
                page,
                groupSelector: '#learner-mobile-nav [role="radiogroup"][aria-label="ערכת צבעים"]',
                afterReload: async () => { await openAccountDrawerIfNeeded(page) },
              })
              await openAccountDrawerIfNeeded(page)
              await clickMode(page, scheme, '#learner-mobile-nav [role="radiogroup"][aria-label="ערכת צבעים"]')
              await assertMode(page, scheme, `${label} drawer restore-scheme`, '#learner-mobile-nav [role="radiogroup"][aria-label="ערכת צבעים"]')
            }
            await shotArea(page, 'account-drawer', width, scheme, '#learner-mobile-nav [role="radiogroup"][aria-label="ערכת צבעים"]')
          }
        } else if (needsAuth && requireAuth) {
          throw new Error('Authenticated cases required but THEME_TEST_EMAIL/THEME_TEST_PASSWORD missing')
        } else if (needsAuth) {
          note(`SKIP ${label} authenticated areas (no credentials; set THEME_REQUIRE_AUTH=1 to require)`)
        }

        const b = badErrors(label)
        assert.deepEqual(b.page, [], `${label} page errors`)
        assert.deepEqual(b.hyd, [], `${label} hydration errors`)
        assert.deepEqual(b.cons, [], `${label} console errors`)
      } finally {
        await context.close().catch(() => {})
      }
    }
  }
  console.log(JSON.stringify({ ok: true, captureOnly, areas: enabledAreas, results: results.length }))
} catch (err) {
  console.error(err?.stack || err?.message || String(err))
  exitCode = 1
} finally {
  await browser.close().catch(() => {})
}
process.exit(exitCode)
