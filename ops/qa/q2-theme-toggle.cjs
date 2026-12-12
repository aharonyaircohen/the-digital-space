// Q2 / MODE=theme-toggle — self-contained, signed-out, read-only QA for the
// shared learner theme radiogroup. Imported by post-deploy-qa.cjs.
// No login, no form fill/submit, no writes, no playback, no new packages.
// Canonical labels/tokens and snapshot logic stay in theme-icon-only.cjs.
'use strict'

const path = require('node:path')
const {
  GROUP,
  MODES,
  assertSnapshot,
  clickMode,
  expectedAttr,
  readThemeSnapshot,
  waitForThemeReady,
} = require('./theme-icon-only.cjs')

const Q2T_MODE = 'theme-toggle'
const Q2T_SCOPE = 'theme-toggle'
const Q2T_STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const Q2T_LANDING_PATH = '/courses/masa-banishima'
const Q2T_LOGIN_PATH = '/login'
const Q2T_WIDTHS = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]
const Q2T_NAV_TIMEOUT_MS = 60000
const Q2T_SHOT_TIMEOUT_MS = 20000
const Q2T_FORBIDDEN_LEARN = /^\/learn\/(?:17530|17532|2)(?:\/|$)/

function Q2T_isLoopbackOrigin(origin) {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:') return false
    return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(url.hostname)
  } catch {
    return false
  }
}

// Only the exact staging origin or an http loopback is ever navigated to.
function Q2T_allowedOrigin(baseUrl) {
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    throw new Error('origin-invalid')
  }
  if (url.username || url.password) throw new Error('origin-credentials')
  const origin = url.origin
  if (origin === Q2T_STAGING_ORIGIN || Q2T_isLoopbackOrigin(origin)) return origin
  throw new Error('origin-denied')
}

function Q2T_isForbiddenPath(pathname) {
  return Q2T_FORBIDDEN_LEARN.test(String(pathname || ''))
}

// This case is read-only: GET/HEAD/OPTIONS on the allowed origin only.
function Q2T_isAllowedRequest(rawUrl, method, origin) {
  let url
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.username || url.password) return false
  if (url.origin !== origin) return false
  if (Q2T_isForbiddenPath(url.pathname)) return false
  return ['GET', 'HEAD', 'OPTIONS'].includes(String(method || 'GET').toUpperCase())
}

function Q2T_parseRgb(color) {
  const text = String(color || '').trim()
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const raw = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
    return [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16))
  }
  const rgb = text.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/i)
  if (!rgb) return null
  const values = rgb.slice(1, 4).map(Number)
  return values.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ? values : null
}

function Q2T_luminance(rgb) {
  const lin = rgb.map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function Q2T_contrastRatio(a, b) {
  const left = Q2T_parseRgb(a)
  const right = Q2T_parseRgb(b)
  if (!left || !right) return null
  const [lo, hi] = [Q2T_luminance(left), Q2T_luminance(right)].sort((x, y) => x - y)
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100
}

// RTL radiogroup mapping owned here for expectation tables: ArrowRight/Up move
// toward the visual start, ArrowLeft/Down toward the visual end (wrap), Home/End ends.
function Q2T_expectedAfterKey(currentMode, key) {
  const index = MODES.indexOf(currentMode)
  if (index < 0) return null
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return MODES[(index - 1 + MODES.length) % MODES.length]
    case 'ArrowLeft':
    case 'ArrowDown':
      return MODES[(index + 1) % MODES.length]
    case 'Home':
      return MODES[0]
    case 'End':
      return MODES[MODES.length - 1]
    default:
      return null
  }
}

/**
 * Snapshot evaluation reusing theme-icon-only.assertSnapshot (single owner for
 * order/names/titles/sizes/stores). Implicit system is normalised to the
 * explicit 'system' expectation for that shared check, then the absence of
 * any persistence is asserted separately. Native scheme is checked here
 * because the shared snapshot does not carry it.
 */
function Q2T_evaluateSnapshot(snapshot, { mode, systemEffective, explicit, expectedEffective }) {
  const expected = expectedEffective || expectedAttr(mode, systemEffective)
  const forShared = explicit
    ? snapshot
    : { ...snapshot, stored: snapshot.stored ?? 'system', cookie: snapshot.cookie ?? 'system' }
  const problems = assertSnapshot(forShared, mode, 'theme-toggle', systemEffective)
  const implicitOk = explicit || (snapshot.stored === null && snapshot.cookie === null)
  if (!implicitOk) problems.push('implicit-persistence-present')
  const native = snapshot.native || {}
  const nativeOk = native.inline === expected && native.computed === expected
  const ok = problems.length === 0 && nativeOk
  return {
    ok,
    problems,
    problemCount: problems.length,
    implicitOk,
    nativeOk,
    expectedEffective: expected,
    reasonCode: ok ? null : (!nativeOk ? 'native-scheme-mismatch' : (!implicitOk ? 'implicit-persistence-present' : 'snapshot-mismatch')),
  }
}

function Q2T_evaluateStored(state, { mode, expectedEffective }) {
  const ok = state.attr === expectedEffective && state.stored === mode && state.cookie === mode
    && state.inline === expectedEffective && state.computed === expectedEffective
  return { ok, reasonCode: ok ? null : 'navigation-persistence' }
}

function Q2T_evaluateFocus(focus) {
  const problems = []
  if (!focus || !focus.insideGroup || !focus.activeMode) problems.push('focus-lost')
  if (focus && focus.activeMode !== focus.checkedMode) problems.push('focus-not-checked')
  const stops = (focus && focus.tabStops) || []
  const zeroStops = stops.filter((s) => s.tabIndex === 0)
  if (stops.length !== MODES.length || zeroStops.length !== 1 || zeroStops[0].mode !== focus.checkedMode
      || stops.some((s) => s.mode !== focus.checkedMode && s.tabIndex !== -1)) {
    problems.push('focus-tabstop')
  }
  if (!focus || !focus.focusVisible) problems.push('focus-visible')
  if (!focus || !focus.outlineStyle || focus.outlineStyle === 'none' || !(focus.outlineWidth >= 2)) {
    problems.push('focus-outline')
  }
  const contrast = focus ? Q2T_contrastRatio(focus.outlineColor, focus.surfaceColor) : null
  if (contrast === null || contrast < 3) problems.push('focus-contrast')
  return { ok: problems.length === 0, problems, contrast, reasonCode: problems[0] || null }
}

// Paint samples: {phase, hasRoot, hasBody, dark, light, cs}. A sample with no
// root and no visible body is not a wrong-theme frame; a frame with a visible
// body (or a root carrying the wrong paint) in the wrong theme fails.
function Q2T_evaluatePaint(samples, expectedEffective, headBeforeBody) {
  const problems = []
  const list = Array.isArray(samples) ? samples : []
  const isWrong = (s) => {
    const attr = s.dark && s.light ? 'conflict' : s.dark ? 'dark' : s.light ? 'light' : 'none'
    return attr !== expectedEffective || s.cs !== expectedEffective
  }
  const checkPhase = (phase, required) => {
    const sample = list.find((s) => s && s.phase === phase)
    if (!sample) {
      if (required) problems.push(`paint-missing-${phase}`)
      return
    }
    if (!sample.hasRoot && !sample.hasBody) return
    if (isWrong(sample)) problems.push(`paint-${phase}-wrong`)
  }
  checkPhase('first-frame', true)
  checkPhase('domcontentloaded', true)
  checkPhase('hydrated', false)
  if (headBeforeBody !== true) problems.push('paint-head-order')
  return { ok: problems.length === 0, problems, sampleCount: list.length, reasonCode: problems[0] || null }
}

// ---- In-page probes (serialised by Playwright; must stay self-contained) ----

function Q2T_probeNative() {
  const root = document.documentElement
  return {
    inline: root && root.style ? (root.style.colorScheme || '') : '',
    computed: root ? (getComputedStyle(root).colorScheme || '') : '',
    osDark: window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches,
  }
}

function Q2T_probeStored() {
  const root = document.documentElement
  const cookiePart = document.cookie.split(';').map((p) => p.trim())
    .find((p) => p.startsWith('tdspace-theme='))
  let stored = null
  try { stored = localStorage.getItem('tdspace-preview-theme') } catch {}
  return {
    attr: root.hasAttribute('data-dark') ? 'dark' : root.hasAttribute('data-light') ? 'light' : 'none',
    inline: root.style.colorScheme || '',
    computed: getComputedStyle(root).colorScheme || '',
    stored,
    cookie: cookiePart ? decodeURIComponent(cookiePart.slice('tdspace-theme='.length)) : null,
  }
}

function Q2T_probeFocus() {
  const groups = [...document.querySelectorAll('[role="radiogroup"][aria-label="ערכת צבעים"]')].filter((g) => {
    const r = g.getBoundingClientRect()
    const s = getComputedStyle(g)
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
  })
  const group = groups[0] || null
  const active = document.activeElement
  const radios = group ? [...group.querySelectorAll('[role="radio"]')] : []
  const checked = radios.find((r) => r.getAttribute('aria-checked') === 'true') || null
  const cs = active && group && group.contains(active) ? getComputedStyle(active) : null
  return {
    insideGroup: !!(group && active && group.contains(active)),
    activeMode: active && group && group.contains(active) ? (active.getAttribute('data-theme-mode') || null) : null,
    checkedMode: checked ? (checked.getAttribute('data-theme-mode') || null) : null,
    tabStops: radios.map((r) => ({ mode: r.getAttribute('data-theme-mode') || '', tabIndex: r.tabIndex })),
    focusVisible: !!(group && active && group.contains(active) && active.matches(':focus-visible')),
    outlineStyle: cs ? (cs.outlineStyle || '') : '',
    outlineWidth: cs ? (parseFloat(cs.outlineWidth) || 0) : 0,
    outlineColor: cs ? (cs.outlineColor || '') : '',
    surfaceColor: group ? (getComputedStyle(group).backgroundColor || '') : '',
    groupCount: groups.length,
  }
}

function Q2T_probePaint() {
  const store = window.__q2tPaint || null
  return {
    samples: store && Array.isArray(store.samples) ? store.samples : [],
    headBeforeBody: store ? store.headBeforeBody : null,
  }
}

function Q2T_captureHydrated() {
  if (typeof window.__q2tCapturePaint === 'function') window.__q2tCapturePaint('hydrated')
  return window.__q2tPaint && Array.isArray(window.__q2tPaint.samples) ? window.__q2tPaint.samples : []
}

// Paint-proof init script: records root paint at first frame / DOMContentLoaded
// and whether the inline theme prepaint script sits in <head> before <body>.
function Q2T_paintInitScript() {
  const store = { samples: [], headBeforeBody: null }
  window.__q2tPaint = store
  const capture = (phase) => {
    const root = document.documentElement
    store.samples.push({
      phase,
      hasRoot: !!root,
      hasBody: !!document.body,
      dark: !!(root && root.hasAttribute('data-dark')),
      light: !!(root && root.hasAttribute('data-light')),
      cs: root && root.style ? (root.style.colorScheme || '') : '',
    })
  }
  window.__q2tCapturePaint = capture
  const raf = window.requestAnimationFrame || ((cb) => setTimeout(cb, 0))
  raf(() => capture('first-frame'))
  document.addEventListener('DOMContentLoaded', () => {
    capture('domcontentloaded')
    const head = document.head
    const body = document.body
    if (!head || !body) { store.headBeforeBody = false; return }
    const themeScript = [...head.querySelectorAll('script')].find((s) =>
      !s.src && (s.textContent || '').includes('__tdspaceThemeRuntime'))
    store.headBeforeBody = !!themeScript
      && !!(themeScript.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING)
  }, { once: true })
}

// One-shot synthetic seed (localStorage only). The sessionStorage guard stops
// an init script from re-seeding after the user (or migration) changed the choice.
function Q2T_seedInitScript(seed) {
  try {
    if (window.sessionStorage.getItem('__q2t-seeded')) return
    window.localStorage.setItem('tdspace-preview-theme', seed)
    window.sessionStorage.setItem('__q2t-seeded', '1')
  } catch {}
}

function Q2T_fail(code) {
  const err = new Error(code)
  err.q2tCode = code
  return err
}

function Q2T_inverse(scheme) {
  return scheme === 'dark' ? 'light' : 'dark'
}

function Q2T_shotName(width, state) {
  return `q2t-${width}-${state}.png`
}

async function Q2T_runThemeToggleCase({ browser, installNetworkGuard, record, note, screenshot, baseUrl, outDir, target, isolated }) {
  const scope = Q2T_SCOPE
  let allOk = true
  const contexts = []

  const recordOk = (name, detail, shot) => {
    record({ scope, name, ok: true, detail, ...(shot ? { shot } : {}) })
  }
  const recordFail = (name, code, detail = '') => {
    allOk = false
    record({ scope, name, ok: false, detail: `reason=${code}${detail ? ` ${detail}` : ''}` })
  }

  // Prod is never exercised by this case. Isolated mode on prod fails closed;
  // a normal prod run records the staging-only skip and moves on.
  if (String(target || '').trim().toLowerCase() !== 'staging') {
    if (isolated) recordFail('theme-toggle case', 'target-not-staging', 'target=prod')
    else recordOk('theme-toggle case', 'staging only (not run on prod)')
    return !isolated
  }

  let allowedOrigin
  try {
    allowedOrigin = Q2T_allowedOrigin(baseUrl)
  } catch (err) {
    recordFail('theme-toggle case', err.q2tCode || 'origin-denied')
    return false
  }

  const shot = async (page, fileName) => {
    const filePath = path.join(outDir, fileName)
    let timer
    try {
      const saved = await Promise.race([
        screenshot(page, filePath),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Q2T_fail('screenshot-timeout')), Q2T_SHOT_TIMEOUT_MS) }),
      ])
      return saved || filePath
    } catch (err) {
      throw err && err.q2tCode ? err : Q2T_fail('screenshot-timeout')
    } finally {
      clearTimeout(timer)
    }
  }

  const installReadOnlyRoute = async (ctx) => {
    await ctx.route('**/*', (route) => {
      const req = route.request()
      if (!Q2T_isAllowedRequest(req.url(), req.method(), allowedOrigin)) return route.abort()
      return route.fallback()
    })
  }

  const newCaseContext = async (widthCtx, osScheme) => {
    const ctx = await browser.newContext({
      viewport: { width: widthCtx.width, height: widthCtx.height },
      locale: 'he-IL',
      colorScheme: osScheme,
      serviceWorkers: 'block',
    })
    contexts.push(ctx)
    await installNetworkGuard(ctx, `${scope}-${widthCtx.width}-${osScheme}`)
    await installReadOnlyRoute(ctx)
    await ctx.addInitScript(Q2T_paintInitScript)
    return ctx
  }

  const gotoChecked = async (page, urlPath, waitUntil = 'load') => {
    let res
    try {
      res = await page.goto(allowedOrigin + urlPath, { waitUntil, timeout: Q2T_NAV_TIMEOUT_MS })
    } catch {
      throw Q2T_fail('navigation-failed')
    }
    if (!res || res.status() !== 200) throw Q2T_fail('navigation-failed')
    return res
  }

  // React/MUI commits selection, paint and OS-tracking asynchronously after a
  // press/flip, so snapshot and focus probes poll (bounded) until they settle.
  const expectSnapshot = async (page, opts) => {
    let lastCode = 'snapshot-mismatch'
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try {
        await waitForThemeReady(page)
      } catch {
        throw Q2T_fail('control-timeout')
      }
      const snap = await readThemeSnapshot(page)
      const native = await page.evaluate(Q2T_probeNative)
      const merged = { ...snap, native }
      const evaluation = Q2T_evaluateSnapshot(merged, opts)
      if (evaluation.ok) return { merged, evaluation }
      lastCode = evaluation.reasonCode
      await page.waitForTimeout(100)
    }
    throw Q2T_fail(lastCode)
  }

  const pollFocus = async (page, predicate) => {
    let last = null
    for (let attempt = 0; attempt < 50; attempt += 1) {
      last = await page.evaluate(Q2T_probeFocus)
      if (predicate(last)) return last
      await page.waitForTimeout(100)
    }
    return last
  }

  const radioLocator = (page, mode) =>
    page.locator(`${GROUP}:visible [role="radio"][data-theme-mode="${mode}"]`).first()

  const runKeyboardFlow = async (page, widthCtx, osScheme) => {
    const detailParts = []
    // Entry: programmatically focus the checked radio as setup, then real Tab out/in.
    const checkedLocator = page.locator(`${GROUP}:visible [role="radio"][aria-checked="true"]`).first()
    await checkedLocator.focus()
    await page.keyboard.press('Shift+Tab')
    const afterShiftTab = await pollFocus(page, (f) => !f.insideGroup)
    if (!afterShiftTab || afterShiftTab.insideGroup) throw Q2T_fail('focus-shift-tab')
    detailParts.push('shift-tab-out=true')
    await page.keyboard.press('Tab')
    const reentered = await pollFocus(page, (f) => f.insideGroup && f.activeMode === f.checkedMode)
    const focusEval = Q2T_evaluateFocus(reentered)
    if (!focusEval.ok) throw Q2T_fail(focusEval.reasonCode || 'focus-lost')
    detailParts.push(`tab-reentry=true focus-visible=true outline-width=${reentered.outlineWidth} contrast=${focusEval.contrast}`)
    let focusShot
    try {
      focusShot = await shot(page, Q2T_shotName(widthCtx.width, `${osScheme}-focus`))
    } catch {
      throw Q2T_fail('screenshot-timeout')
    }

    const arrowSteps = [
      ['ArrowLeft', 'light'],
      ['ArrowRight', 'system'],
      ['ArrowDown', 'light'],
      ['ArrowUp', 'system'],
      ['End', 'dark'],
      ['ArrowLeft', 'system'],
      ['Home', 'system'],
    ]
    let lightShot
    let current = reentered.checkedMode
    for (const [key, expectedMode] of arrowSteps) {
      if (Q2T_expectedAfterKey(current, key) !== expectedMode) throw Q2T_fail('keyboard-sequence')
      await page.keyboard.press(key)
      const focus = await pollFocus(page,
        (f) => f.activeMode === expectedMode && f.checkedMode === expectedMode)
      if (!focus || focus.activeMode !== expectedMode || focus.checkedMode !== expectedMode) {
        throw Q2T_fail('keyboard-sequence')
      }
      await expectSnapshot(page, {
        mode: expectedMode,
        systemEffective: osScheme,
        explicit: true,
      })
      current = expectedMode
      if (expectedMode === 'light' && !lightShot) {
        lightShot = await shot(page, Q2T_shotName(widthCtx.width, 'light-selected'))
      }
    }
    detailParts.push('arrows=true home-end=true wrap=true')

    // Real Enter/Space activation: programmatic focus is setup only, so the
    // press itself must change the selection.
    const activateByKey = async (key, targetMode) => {
      await radioLocator(page, targetMode).focus()
      const before = await page.evaluate(Q2T_probeFocus)
      if (before.checkedMode === targetMode) throw Q2T_fail('activation-setup')
      await page.keyboard.press(key)
      const after = await pollFocus(page,
        (f) => f.checkedMode === targetMode && f.activeMode === targetMode)
      if (!after || after.checkedMode !== targetMode || after.activeMode !== targetMode) {
        throw Q2T_fail(key === 'Enter' ? 'activation-enter' : 'activation-space')
      }
      await expectSnapshot(page, { mode: targetMode, systemEffective: osScheme, explicit: true })
    }
    await activateByKey('Enter', 'light')
    detailParts.push('enter=true')
    await activateByKey('Space', 'dark')
    detailParts.push('space=true')
    const darkShot = await shot(page, Q2T_shotName(widthCtx.width, 'dark-selected'))

    // End on the explicit inverse of the OS so the navigation segment below
    // proves an opposite-OS choice survives a full same-origin navigation.
    // (Space above selected dark, which is already the inverse on a light OS.)
    const inverse = Q2T_inverse(osScheme)
    if (osScheme === 'dark') await activateByKey('Enter', inverse)
    return { detail: detailParts.join(' '), focusShot, lightShot, darkShot, finalMode: inverse }
  }

  const runMainContext = async (widthCtx, osScheme) => {
    const ctx = await newCaseContext(widthCtx, osScheme)
    let page = null
    try {
      page = await ctx.newPage()
      await gotoChecked(page, Q2T_LOGIN_PATH)
      await page.waitForLoadState('networkidle').catch(() => {})

      // Captured paint (first frame, DOMContentLoaded) plus a hydrated sample.
      await page.evaluate(Q2T_captureHydrated)
      const paint = await page.evaluate(Q2T_probePaint)
      const paintEval = Q2T_evaluatePaint(paint.samples, osScheme, paint.headBeforeBody)
      if (!paintEval.ok) throw Q2T_fail(paintEval.reasonCode)

      recordOk('theme-toggle paint',
        `width=${widthCtx.width} os=${osScheme} expected=${osScheme} samples=${paintEval.sampleCount} head-before-body=${paint.headBeforeBody === true}`)
      const { evaluation } = await expectSnapshot(page, {
        mode: 'system', systemEffective: osScheme, explicit: false,
      })
      const systemShot = await shot(page, Q2T_shotName(widthCtx.width, `${osScheme}-system`))
      recordOk('theme-toggle default OS',
        `width=${widthCtx.width} os=${osScheme} mode=system attr=${osScheme} native=${evaluation.expectedEffective} stored=none cookie=none`, systemShot)

      // OS tracking while implicit: flip and flip back.
      const flipped = Q2T_inverse(osScheme)
      await page.emulateMedia({ colorScheme: flipped })
      await expectSnapshot(page, { mode: 'system', systemEffective: flipped, explicit: false })
      await page.emulateMedia({ colorScheme: osScheme })
      await expectSnapshot(page, { mode: 'system', systemEffective: osScheme, explicit: false })
      recordOk('theme-toggle system tracking', `width=${widthCtx.width} os=${osScheme} flipped=${flipped} tracked=true`)

      const keyboard = await runKeyboardFlow(page, widthCtx, osScheme)
      recordOk('theme-toggle keyboard focus/activation',
        `width=${widthCtx.width} os=${osScheme} ${keyboard.detail}`, keyboard.focusShot || keyboard.darkShot)

      // Full same-origin navigation landing -> login keeps the explicit inverse.
      const inverse = Q2T_inverse(osScheme)
      await gotoChecked(page, Q2T_LANDING_PATH)
      const landingState = await page.evaluate(Q2T_probeStored)
      const landingEval = Q2T_evaluateStored(landingState, { mode: inverse, expectedEffective: inverse })
      if (!landingEval.ok) throw Q2T_fail('navigation-persistence')
      await gotoChecked(page, Q2T_LOGIN_PATH)
      await expectSnapshot(page, { mode: inverse, systemEffective: osScheme, explicit: true })
      await page.reload({ waitUntil: 'load', timeout: Q2T_NAV_TIMEOUT_MS })
      await expectSnapshot(page, { mode: inverse, systemEffective: osScheme, explicit: true })
      recordOk('theme-toggle navigation persistence',
        `width=${widthCtx.width} os=${osScheme} mode=${inverse} landing=true login=true reload=true`, keyboard.darkShot)

      // Explicit system returns to OS tracking.
      try {
        await clickMode(page, 'system')
      } catch {
        throw Q2T_fail('control-timeout')
      }
      await expectSnapshot(page, { mode: 'system', systemEffective: osScheme, explicit: true })
      await page.emulateMedia({ colorScheme: flipped })
      await expectSnapshot(page, { mode: 'system', systemEffective: flipped, explicit: true })
      await page.emulateMedia({ colorScheme: osScheme })
      await expectSnapshot(page, { mode: 'system', systemEffective: osScheme, explicit: true })
      recordOk('theme-toggle explicit system tracking',
        `width=${widthCtx.width} os=${osScheme} mode=system flipped=${flipped} tracked=true`)
    } catch (err) {
      recordFail('theme-toggle context', err && err.q2tCode ? err.q2tCode : 'generic-failure',
        `width=${widthCtx.width} os=${osScheme}`)
    } finally {
      if (page) await page.close().catch(() => {})
      await ctx.close().catch(() => {})
    }
  }

  const runPaintBlockedContext = async (widthCtx, osScheme) => {
    const inverse = Q2T_inverse(osScheme)
    const ctx = await newCaseContext(widthCtx, osScheme)
    let page = null
    let blockedJs = 0
    try {
      await ctx.addCookies([{ name: 'tdspace-theme', value: inverse, url: `${allowedOrigin}/`, sameSite: 'Lax' }])
      // Last-registered route runs first: block only Next JS bundles, keep CSS/fonts.
      await ctx.route('**/*', (route) => {
        let pathname = ''
        try { pathname = new URL(route.request().url()).pathname } catch { pathname = '' }
        if (pathname.startsWith('/_next/static/') && pathname.endsWith('.js')) {
          blockedJs += 1
          return route.abort()
        }
        return route.fallback()
      })
      page = await ctx.newPage()
      await gotoChecked(page, Q2T_LOGIN_PATH, 'domcontentloaded')
      const paint = await page.evaluate(Q2T_probePaint)
      const paintEval = Q2T_evaluatePaint(paint.samples, inverse, paint.headBeforeBody)
      if (!paintEval.ok) throw Q2T_fail(paintEval.reasonCode)
      if (blockedJs === 0) throw Q2T_fail('paint-js-not-blocked')
      const blockedShot = await shot(page, Q2T_shotName(widthCtx.width, `${inverse}-paint-blocked`))
      recordOk('theme-toggle paint blocked-js',
        `width=${widthCtx.width} os=${osScheme} expected=${inverse} samples=${paintEval.sampleCount} head-before-body=${paint.headBeforeBody === true} blocked-js=${blockedJs}`, blockedShot)
    } catch (err) {
      recordFail('theme-toggle paint blocked-js', err && err.q2tCode ? err.q2tCode : 'generic-failure',
        `width=${widthCtx.width} os=${osScheme}`)
    } finally {
      if (page) await page.close().catch(() => {})
      await ctx.close().catch(() => {})
    }
  }

  const runLegacyContext = async (widthCtx, kind) => {
    const osScheme = kind === 'conflict' ? 'light' : 'dark'
    const ctx = await newCaseContext(widthCtx, osScheme)
    let page = null
    try {
      if (kind === 'conflict') {
        await ctx.addCookies([{ name: 'tdspace-theme', value: 'dark', url: `${allowedOrigin}/`, sameSite: 'Lax' }])
        await ctx.addInitScript(Q2T_seedInitScript, '"light"')
      } else {
        await ctx.addInitScript(Q2T_seedInitScript, '"light"')
      }
      page = await ctx.newPage()
      await gotoChecked(page, Q2T_LOGIN_PATH)
      const expectedMode = kind === 'conflict' ? 'dark' : 'light'
      await expectSnapshot(page, { mode: expectedMode, systemEffective: osScheme, explicit: true })
      await page.reload({ waitUntil: 'load', timeout: Q2T_NAV_TIMEOUT_MS })
      await expectSnapshot(page, { mode: expectedMode, systemEffective: osScheme, explicit: true })
      recordOk(kind === 'conflict' ? 'theme-toggle legacy conflict' : 'theme-toggle legacy quoted migration',
        `width=${widthCtx.width} os=${osScheme} mode=${expectedMode} cookie=${expectedMode} stored=${expectedMode} reload=true`)
    } catch (err) {
      recordFail(kind === 'conflict' ? 'theme-toggle legacy conflict' : 'theme-toggle legacy quoted migration',
        err && err.q2tCode ? err.q2tCode : 'generic-failure', `width=${widthCtx.width} os=${osScheme}`)
    } finally {
      if (page) await page.close().catch(() => {})
      await ctx.close().catch(() => {})
    }
  }

  try {
    for (const widthCtx of Q2T_WIDTHS) {
      await runMainContext(widthCtx, 'light')
      await runMainContext(widthCtx, 'dark')
      await runPaintBlockedContext(widthCtx, 'light')
      await runPaintBlockedContext(widthCtx, 'dark')
      await runLegacyContext(widthCtx, 'conflict')
      await runLegacyContext(widthCtx, 'quoted')
    }
  } catch (err) {
    recordFail('theme-toggle case', err && err.q2tCode ? err.q2tCode : 'generic-failure')
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => {})
    if (note) note(`[${scope}] contexts closed=${contexts.length}`)
  }
  return allOk
}

module.exports = {
  Q2T_MODE,
  Q2T_SCOPE,
  Q2T_STAGING_ORIGIN,
  Q2T_LANDING_PATH,
  Q2T_LOGIN_PATH,
  Q2T_WIDTHS,
  Q2T_FORBIDDEN_LEARN,
  Q2T_isLoopbackOrigin,
  Q2T_allowedOrigin,
  Q2T_isForbiddenPath,
  Q2T_isAllowedRequest,
  Q2T_parseRgb,
  Q2T_contrastRatio,
  Q2T_expectedAfterKey,
  Q2T_evaluateSnapshot,
  Q2T_evaluateStored,
  Q2T_evaluateFocus,
  Q2T_evaluatePaint,
  Q2T_probeNative,
  Q2T_probeStored,
  Q2T_probeFocus,
  Q2T_probePaint,
  Q2T_captureHydrated,
  Q2T_paintInitScript,
  Q2T_seedInitScript,
  Q2T_runThemeToggleCase,
}
