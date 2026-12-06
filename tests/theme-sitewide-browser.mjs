#!/usr/bin/env node
/**
 * Local browser smoke for sitewide theme (no secrets, no env files).
 * Usage:
 *   THEME_BASE_URL=http://127.0.0.1:8957 \
 *   PLAYWRIGHT_CORE=/srv/ops/qa/node_modules/playwright-core \
 *   PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
 *   node tests/theme-sitewide-browser.mjs
 *
 * Defaults: THEME_BASE_URL/PROOF_BASE_URL -> http://127.0.0.1:3100 (documented free local port; 8957 used in local production audit examples).
 * Optional: SCREENSHOT_DIR=/tmp/theme-smoke-shots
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
  throw new Error('Playwright not found. Set PLAYWRIGHT_CORE=/srv/ops/qa/node_modules/playwright-core (and PLAYWRIGHT_BROWSERS_PATH if needed).')
}

function loopbackBase(raw) {
  const u = new URL(raw)
  const ok = (u.protocol === 'http:' || u.protocol === 'https:') && ['127.0.0.1', 'localhost', '::1'].includes(u.hostname)
  assert.ok(ok, `Base URL must be loopback only, got ${u.origin}`)
  return u.origin
}

const base = loopbackBase(process.env.THEME_BASE_URL || process.env.PROOF_BASE_URL || 'http://127.0.0.1:3100')
const screenshotDir = process.env.SCREENSHOT_DIR || ''
if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true })

const STORAGE = 'tdspace-preview-theme'
const COOKIE = 'tdspace-theme'
const GROUP = '[role="radiogroup"][aria-label="ערכת צבעים"]'
const radio = (mode) => `${GROUP}:visible [role="radio"][data-theme-mode="${mode}"]`

const results = []
const consoleEvents = []
const pageErrors = []
const note = (msg) => { console.log(msg) }
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  note(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) throw new Error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`)
}

async function shot(page, name) {
  if (!screenshotDir) return
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage: true }).catch(() => {})
}

async function state(page) {
  return page.evaluate(({ STORAGE }) => {
    const h = document.documentElement
    const groups = [...document.querySelectorAll('[role="radiogroup"][aria-label="ערכת צבעים"]')]
    const group = groups.find(g => { const r = g.getBoundingClientRect(); const s = getComputedStyle(g); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }) || groups[0]
    const checked = group ? group.querySelector('[role="radio"][aria-checked="true"]') : null
    const mode = checked ? (checked.getAttribute('data-theme-mode') || checked.value || null) : null
    let stored = null
    try { stored = localStorage.getItem(STORAGE) } catch {}
    const cookie = document.cookie.split(';').map(p => p.trim()).find(p => p.startsWith('tdspace-theme='))
    return {
      attr: h.hasAttribute('data-dark') ? 'dark' : h.hasAttribute('data-light') ? 'light' : 'none',
      inlineColorScheme: h.style.colorScheme || '',
      computedColorScheme: getComputedStyle(h).colorScheme || '',
      mode,
      stored,
      cookie: cookie ? decodeURIComponent(cookie.slice('tdspace-theme='.length)) : null,
      path: location.pathname,
    }
  }, { STORAGE })
}

async function waitForGroup(page) {
  await page.locator(`${GROUP}:visible [role="radio"]:not([disabled])`).first().waitFor({ state: 'visible', timeout: 30000 })
}

async function clickMode(page, mode) {
  await page.locator(radio(mode)).first().click()
  await page.waitForTimeout(300)
}

function attachErrors(page, label) {
  page.on('console', msg => {
    const type = msg.type()
    if (type === 'error' || type === 'warning') consoleEvents.push({ label, type, text: msg.text() })
  })
  page.on('pageerror', err => { pageErrors.push({ label, text: String(err && err.message || err) }) })
  page.on('crash', () => { pageErrors.push({ label, text: 'page crashed' }) })
}

function isBenignNetworkDiagnostic(msg) {
  const t = msg.text || ''
  // Only expected blocked-resource / favicon / extension noise. Never React/hydration.
  return /favicon|Failed to load resource|ERR_BLOCKED_BY_CLIENT|ERR_FAILED|net::ERR_ABORTED|chrome-extension/i.test(t)
}

function isHydrationOrReactError(text) {
  return /hydrat|content does not match|did not match|Minified React error|Text content does not match|server rendered HTML/i.test(text || '')
}

function assertNoBadErrors(label) {
  const badPage = pageErrors.filter(e => e.label === label)
  assert.deepEqual(badPage, [], `${label}: page errors`)

  // Hydration/mismatch/MinifiedReacterror from ALL console errors/warnings (independent of benign filter).
  const hydration = consoleEvents.filter(e => e.label === label && isHydrationOrReactError(e.text))
  assert.deepEqual(hydration, [], `${label}: hydration/React mismatch errors`)

  const badConsole = consoleEvents.filter(e => e.label === label && !isHydrationOrReactError(e.text) && !isBenignNetworkDiagnostic(e))
  assert.deepEqual(badConsole, [], `${label}: unexpected console errors/warnings`)
}

const pw = resolvePlaywright()
const browser = await pw.chromium.launch({ headless: true })
let exitCode = 0
try {
  // --- OS light, no choice: actual learner route renders and follows OS light ---
  {
    const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    attachErrors(page, 'landing-light-nochoice')
    const res = await page.goto(base + '/courses/masa-banishima', { waitUntil: 'domcontentloaded', timeout: 30000 })
    assert.ok(res && res.status() === 200, `GET /courses/masa-banishima expected 200, got ${res?.status()}`)
    await waitForGroup(page)
    const s = await state(page)
    record('actual /courses/masa-banishima no-choice follows OS light', s.path === '/courses/masa-banishima' && s.attr === 'light' && s.mode === 'system' && s.cookie === null && s.stored === null && s.inlineColorScheme === 'light' && s.computedColorScheme === 'light', JSON.stringify(s))
    await shot(page, 'course-light-nochoice')

    // choose dark via actual radio; both stores; full navigation to login; reload retains
    await clickMode(page, 'dark')
    const afterDark = await state(page)
    record('course page dark radio sets both stores', afterDark.attr === 'dark' && afterDark.mode === 'dark' && afterDark.cookie === 'dark' && afterDark.stored === 'dark' && afterDark.inlineColorScheme === 'dark' && afterDark.computedColorScheme === 'dark', JSON.stringify(afterDark))
    await shot(page, 'course-dark-selected')

    const navRes = await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 })
    assert.ok(navRes && navRes.status() === 200, `GET /login expected 200, got ${navRes?.status()}`)
    await waitForGroup(page)
    const onLogin = await state(page)
    record('full navigation course->/login retains dark', onLogin.path === '/login' && onLogin.attr === 'dark' && onLogin.mode === 'dark' && onLogin.cookie === 'dark' && onLogin.stored === 'dark' && onLogin.inlineColorScheme === 'dark' && onLogin.computedColorScheme === 'dark', JSON.stringify(onLogin))

    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
    await waitForGroup(page)
    const reloaded = await state(page)
    record('reload retains dark mode', reloaded.attr === 'dark' && reloaded.mode === 'dark' && reloaded.cookie === 'dark' && reloaded.stored === 'dark' && reloaded.inlineColorScheme === 'dark' && reloaded.computedColorScheme === 'dark', JSON.stringify(reloaded))

    // light from dark: native color-scheme must follow actual MUI mode
    await clickMode(page, 'light')
    const afterLight = await state(page)
    record('light radio after dark sets native colorScheme and stores', afterLight.attr === 'light' && afterLight.mode === 'light' && afterLight.cookie === 'light' && afterLight.stored === 'light' && afterLight.inlineColorScheme === 'light' && afterLight.computedColorScheme === 'light', JSON.stringify(afterLight))

    // explicit system persists and follows OS changes
    await clickMode(page, 'system')
    const afterSystem = await state(page)
    record('explicit system persists in both stores', afterSystem.mode === 'system' && afterSystem.cookie === 'system' && afterSystem.stored === 'system' && afterSystem.attr === 'light' && afterSystem.inlineColorScheme === 'light' && afterSystem.computedColorScheme === 'light', JSON.stringify(afterSystem))
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(200)
    const sysDark = await state(page)
    record('system follows OS change to dark', sysDark.attr === 'dark' && sysDark.mode === 'system' && sysDark.cookie === 'system' && sysDark.inlineColorScheme === 'dark' && sysDark.computedColorScheme === 'dark', JSON.stringify(sysDark))
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForTimeout(200)
    const sysLight = await state(page)
    record('system follows OS change to light', sysLight.attr === 'light' && sysLight.mode === 'system' && sysLight.inlineColorScheme === 'light' && sysLight.computedColorScheme === 'light', JSON.stringify(sysLight))

    // Cross-tab storage event: other tab sets dark.
    await page.evaluate((STORAGE) => {
      localStorage.setItem(STORAGE, 'dark')
      window.dispatchEvent(new StorageEvent('storage', { key: STORAGE, newValue: 'dark', storageArea: localStorage }))
    }, STORAGE)
    await page.waitForTimeout(300)
    const crossTab = await state(page)
    record('cross-tab storage event updates mode and native colorScheme', crossTab.attr === 'dark' && crossTab.mode === 'dark' && crossTab.cookie === 'dark' && crossTab.stored === 'dark' && crossTab.inlineColorScheme === 'dark' && crossTab.computedColorScheme === 'dark', JSON.stringify(crossTab))
    assertNoBadErrors('landing-light-nochoice')
    await context.close()
  }

  // --- OS dark, no choice ---
  {
    const context = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    attachErrors(page, 'login-dark-nochoice')
    const res = await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 })
    assert.ok(res && res.status() === 200, `GET /login expected 200, got ${res?.status()}`)
    await waitForGroup(page)
    const s = await state(page)
    record('no-choice follows OS dark on /login', s.path === '/login' && s.attr === 'dark' && s.mode === 'system' && s.cookie === null && s.stored === null && s.inlineColorScheme === 'dark' && s.computedColorScheme === 'dark', JSON.stringify(s))
    assertNoBadErrors('login-dark-nochoice')
    await context.close()
  }

  // --- legacy LS migration ---
  {
    const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1280, height: 800 } })
    await context.addInitScript(({ STORAGE }) => {
      try { localStorage.setItem(STORAGE, '"light"') } catch {} // quoted legacy form
    }, { STORAGE })
    const page = await context.newPage()
    attachErrors(page, 'legacy-migration')
    const res = await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 })
    assert.ok(res && res.status() === 200, `GET /login expected 200, got ${res?.status()}`)
    await waitForGroup(page)
    const s = await state(page)
    record('legacy quoted localStorage migrates to canonical cookie+LS', s.attr === 'light' && s.cookie === 'light' && s.stored === 'light' && s.inlineColorScheme === 'light' && s.computedColorScheme === 'light', JSON.stringify(s))
    assertNoBadErrors('legacy-migration')
    await context.close()
  }

  // --- head script dark before first frame with OS light when Next JS bundles blocked ---
  {
    const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1280, height: 800 } })
    await context.addCookies([{ name: COOKIE, value: 'dark', url: base + '/', sameSite: 'Lax' }])
    const page = await context.newPage()
    attachErrors(page, 'blocked-bundles')
    await page.addInitScript(() => {
      const proof = { seen: [], firstFrame: null, domContentLoaded: null, headScriptOrder: null }
      window.__themePaintProof = proof
      const capture = (phase) => {
        const h = document.documentElement
        if (!h) return { phase, dark: false, light: false, cs: '', rs: document.readyState, hasRoot: false }
        return {
          phase,
          dark: h.hasAttribute('data-dark'),
          light: h.hasAttribute('data-light'),
          cs: h.style ? h.style.colorScheme : '',
          rs: document.readyState,
          hasRoot: true,
        }
      }
      const attachObserver = () => {
        const h = document.documentElement
        if (!h) {
          // document-start safe: observe document until documentElement exists
          const waitForRoot = new MutationObserver(() => {
            if (document.documentElement) {
              waitForRoot.disconnect()
              attachObserver()
            }
          })
          waitForRoot.observe(document, { childList: true, subtree: true })
          return
        }
        const push = () => proof.seen.push(capture('mutation'))
        push()
        const obs = new MutationObserver(push)
        obs.observe(h, { attributes: true, attributeFilter: ['data-dark', 'data-light', 'style'] })
      }
      attachObserver()

      // First frame snapshot (before paint).
      const raf = window.requestAnimationFrame || ((cb) => setTimeout(cb, 0))
      raf(() => { proof.firstFrame = capture('first-frame-raf') })

      document.addEventListener('DOMContentLoaded', () => {
        proof.domContentLoaded = capture('domcontentloaded')
        const head = document.head
        proof.headScriptOrder = head
          ? [...head.querySelectorAll('script')].map(s => ({
              inline: !s.src,
              hasThemeMarker: (s.textContent || '').includes('__tdspaceThemeRuntime'),
              src: s.src ? new URL(s.src, location.href).pathname : null,
            }))
          : []
      }, { once: true })
    })

    let blocked = 0
    await page.route('**/*', route => {
      const reqUrl = new URL(route.request().url())
      // Block ONLY Next .js bundles (allow CSS/fonts/other assets).
      if (reqUrl.pathname.startsWith('/_next/static/') && reqUrl.pathname.endsWith('.js')) {
        blocked++
        return route.abort()
      }
      return route.continue()
    })

    // Do not swallow goto failures.
    const res = await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 })
    assert.ok(res && res.status() === 200, `GET /login expected 200, got ${res?.status()}`)

    // Ensure first-frame RAF snapshot was captured.
    await page.waitForFunction(() => window.__themePaintProof && window.__themePaintProof.firstFrame, null, { timeout: 5000 })
    const proof = await page.evaluate(() => window.__themePaintProof)
    const finalPaint = await page.evaluate(() => {
      const h = document.documentElement
      return { dark: h.hasAttribute('data-dark'), light: h.hasAttribute('data-light'), cs: h.style.colorScheme }
    })

    // Assert at FIRST frame (raf) and at DOMContentLoaded: dark cookie with OS light => dark.
    assert.ok(proof.firstFrame, 'first-frame raf snapshot captured')
    record('first frame (raf, OS light + dark cookie) is dark before paint', proof.firstFrame.dark === true && proof.firstFrame.light === false && proof.firstFrame.cs === 'dark', JSON.stringify(proof.firstFrame))
    assert.ok(proof.domContentLoaded, 'domcontentloaded snapshot captured')
    record('DOMContentLoaded paint is dark (OS light + dark cookie)', proof.domContentLoaded.dark === true && proof.domContentLoaded.light === false && proof.domContentLoaded.cs === 'dark', JSON.stringify(proof.domContentLoaded))
    record('final DOM paint is dark with blocked Next JS bundles', finalPaint.dark === true && finalPaint.light === false && finalPaint.cs === 'dark', JSON.stringify(finalPaint))
    record('only Next .js bundles were blocked (some blocked)', blocked > 0, `blocked_js=${blocked}`)

    // head script order capture (helpful proof): theme marker script exists in head.
    const themeScriptInHead = Array.isArray(proof.headScriptOrder) && proof.headScriptOrder.some(s => s.inline && s.hasThemeMarker)
    record('inline theme prepaint script present in head (blocked-bundles case)', themeScriptInHead === true, JSON.stringify(proof.headScriptOrder))

    assertNoBadErrors('blocked-bundles')
    await context.close()
  }

  // --- keyboard + target sizes at 390 and 1280 ---
  for (const vp of [{ width: 390, height: 844, name: '390' }, { width: 1280, height: 800, name: '1280' }]) {
    const context = await browser.newContext({ colorScheme: 'light', viewport: { width: vp.width, height: vp.height } })
    const page = await context.newPage()
    attachErrors(page, `kbd-${vp.name}`)
    const res = await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 })
    assert.ok(res && res.status() === 200, `GET /login expected 200, got ${res?.status()}`)
    await waitForGroup(page)

    // target sizes >= 44px
    const sizes = await page.evaluate((GROUP) => {
      const group = [...document.querySelectorAll(GROUP)].find(g => { const r = g.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
      if (!group) return []
      return [...group.querySelectorAll('[role="radio"]')].map(r => {
        const b = r.getBoundingClientRect()
        return { w: b.width, h: b.height, mode: r.getAttribute('data-theme-mode'), tabindex: r.tabIndex, checked: r.getAttribute('aria-checked') === 'true' }
      })
    }, GROUP)
    assert.ok(sizes.length === 3, `expected 3 radios at ${vp.name}`)
    for (const s of sizes) {
      assert.ok(s.w >= 44, `radio ${s.mode} width >= 44 at ${vp.name}: ${s.w}`)
      assert.ok(s.h >= 44, `radio ${s.mode} height >= 44 at ${vp.name}: ${s.h}`)
    }
    record(`radio targets >= 44px at ${vp.name}`, true, JSON.stringify(sizes.map(s => ({ mode: s.mode, w: s.w, h: s.h }))))

    // Roving tabindex: selected is tab stop, others -1.
    const selectedSize = sizes.find(s => s.checked)
    assert.ok(selectedSize, `selected radio exists at ${vp.name}`)
    assert.equal(selectedSize.tabindex, 0, `selected radio tabindex=0 at ${vp.name}`)
    for (const s of sizes.filter(s => !s.checked)) {
      assert.equal(s.tabindex, -1, `non-selected ${s.mode} tabindex=-1 at ${vp.name}`)
    }
    record(`roving tabindex correct at ${vp.name}`, true, JSON.stringify(sizes.map(s => ({ mode: s.mode, tabindex: s.tabindex, checked: s.checked }))))

    // Real keyboard re-entry: focus selected (setup), Shift+Tab out, Tab back in.
    const selected = page.locator(`${GROUP}:visible [role="radio"][aria-checked="true"]`).first()
    await selected.focus()
    await page.waitForTimeout(50)
    // Move to preceding control
    await page.keyboard.press('Shift+Tab')
    await page.waitForTimeout(100)
    const afterShiftTab = await page.evaluate((GROUP) => {
      const group = [...document.querySelectorAll(GROUP)].find(g => { const r = g.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
      const ae = document.activeElement
      return { insideGroup: !!(group && ae && group.contains(ae)), mode: ae?.getAttribute?.('data-theme-mode') || null, tag: ae?.tagName || null }
    }, GROUP)
    record(`Shift+Tab moves focus outside radiogroup at ${vp.name}`, afterShiftTab.insideGroup === false, JSON.stringify(afterShiftTab))

    // Tab back in - should land on selected radio (the tab stop)
    await page.keyboard.press('Tab')
    await page.waitForTimeout(100)
    const afterTab = await page.evaluate((GROUP) => {
      const ae = document.activeElement
      const group = [...document.querySelectorAll(GROUP)].find(g => { const r = g.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
      const radios = group ? [...group.querySelectorAll('[role="radio"]')] : []
      const cs = ae ? getComputedStyle(ae) : null
      return {
        mode: ae?.getAttribute?.('data-theme-mode') || null,
        checked: ae?.getAttribute?.('aria-checked') === 'true',
        insideGroup: !!(group && ae && group.contains(ae)),
        focusVisible: !!(ae && ae.matches(':focus-visible')),
        outlineStyle: cs?.outlineStyle || '',
        outlineWidth: cs ? parseFloat(cs.outlineWidth) || 0 : 0,
        tabStops: radios.map(r => ({ mode: r.getAttribute('data-theme-mode'), tabindex: r.tabIndex, checked: r.getAttribute('aria-checked') === 'true' })),
      }
    }, GROUP)
    record(`Tab re-enters on selected radio at ${vp.name}`, afterTab.insideGroup === true && afterTab.checked === true && afterTab.mode === 'system', JSON.stringify({ mode: afterTab.mode, checked: afterTab.checked, insideGroup: afterTab.insideGroup }))
    record(`Tab focus shows :focus-visible with outline >=2px at ${vp.name}`, afterTab.focusVisible === true && afterTab.outlineStyle !== 'none' && afterTab.outlineWidth >= 2, JSON.stringify({ focusVisible: afterTab.focusVisible, outlineStyle: afterTab.outlineStyle, outlineWidth: afterTab.outlineWidth }))
    // others still tabindex -1
    const nonSelected = (afterTab.tabStops || []).filter(r => !r.checked)
    record(`non-selected radios remain tabindex=-1 at ${vp.name}`, nonSelected.length === 2 && nonSelected.every(r => r.tabindex === -1), JSON.stringify(afterTab.tabStops))

    const focusedMode = () => page.evaluate(() => document.activeElement?.getAttribute('data-theme-mode'))

    // RTL: ArrowLeft moves to next (visual left = next in RTL row order as implemented)
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(100)
    const afterLeft = await state(page)
    record(`ArrowLeft moves+selects next in RTL at ${vp.name}`, afterLeft.mode === 'light' && await focusedMode() === 'light', JSON.stringify(afterLeft))

    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(100)
    const afterRight = await state(page)
    record(`ArrowRight moves+selects previous in RTL at ${vp.name}`, afterRight.mode === 'system' && await focusedMode() === 'system', JSON.stringify(afterRight))

    // Home/End
    await page.keyboard.press('End')
    await page.waitForTimeout(100)
    const afterEnd = await state(page)
    record(`End selects last radio at ${vp.name}`, afterEnd.mode === 'dark' && await focusedMode() === 'dark', JSON.stringify(afterEnd))
    await page.keyboard.press('Home')
    await page.waitForTimeout(100)
    const afterHome = await state(page)
    record(`Home selects first radio at ${vp.name}`, afterHome.mode === 'system' && await focusedMode() === 'system', JSON.stringify(afterHome))

    assertNoBadErrors(`kbd-${vp.name}`)
    await context.close()
  }

  // --- unmatched 404 route still themed ---
  {
    const context = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    attachErrors(page, 'notfound')
    const res = await page.goto(base + '/this-route-does-not-exist-' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 30000 })
    // should be 404
    record('unmatched route returns 404', !!res && res.status() === 404, `status=${res?.status()}`)
    await waitForGroup(page)
    const s = await state(page)
    record('unmatched 404 renders themed radiogroup and follows OS dark', s.attr === 'dark' && s.mode === 'system', JSON.stringify(s))
    assertNoBadErrors('notfound')
    await context.close()
  }

  const badPage = pageErrors
  const badHydration = consoleEvents.filter(e => isHydrationOrReactError(e.text))
  const badConsole = consoleEvents.filter(e => !isHydrationOrReactError(e.text) && !isBenignNetworkDiagnostic(e))
  if (badPage.length || badHydration.length || badConsole.length) {
    console.error('Page/console errors:', JSON.stringify({ badPage, badHydration, badConsole }, null, 2))
    throw new Error('Unexpected page/console errors detected')
  }
  console.log(`\nAll ${results.length} theme browser checks passed.`)
} catch (err) {
  console.error(err?.stack || err?.message || String(err))
  exitCode = 1
} finally {
  await browser.close().catch(() => {})
}
process.exit(exitCode)
