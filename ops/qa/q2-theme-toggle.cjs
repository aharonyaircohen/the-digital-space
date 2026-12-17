// Q2 / MODE=theme-toggle — self-contained, signed-out, read-only QA for the
// shared learner theme radiogroup. Imported by post-deploy-qa.cjs.
// No login, no form fill/submit, no writes, no playback, no new packages.
// Canonical labels/tokens and snapshot logic stay in theme-icon-only.cjs.
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { captureMaskedScreenshot } = require('./visual-baseline-masking.cjs')
const {
  GROUP, hasThemeMenu, runThemeMenuKeyboard, clickMode: selectThemeMode,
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
const Q2T_PAINT_WAIT_MS = 15000
// Continuous paint samples are capped at this many frames (bounded memory);
// the final checkpoint sample is reserved beyond the cap (see the init
// script, which spells the same literal because it is serialised in-page).
const Q2T_PAINT_MAX_SAMPLES = 1200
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

function Q2T_parseAlpha(token) {
  if (token === undefined || token === null || token === '') return 1
  const text = String(token).trim()
  const percent = text.endsWith('%')
  const value = Number(percent ? text.slice(0, -1) : text)
  if (!Number.isFinite(value)) return null
  const alpha = percent ? value / 100 : value
  return alpha >= 0 && alpha <= 1 ? alpha : null
}

// Alpha is preserved, never discarded: a translucent colour has no single
// opaque RGB value until it is composited over a backdrop.
function Q2T_parseRgba(color) {
  const text = String(color || '').trim().toLowerCase()
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/)
  if (hex) {
    const raw = hex[1].length <= 4 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(raw.slice(i, i + 2), 16))
    const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a }
  }
  const rgb = text.match(
    /^rgba?\(\s*(\d{1,3})\s*(?:,\s*|\s+)(\d{1,3})\s*(?:,\s*|\s+)(\d{1,3})\s*(?:(?:,\s*|\/\s*)([\d.]+%?)\s*)?\)$/)
  if (!rgb) return null
  const [r, g, b] = rgb.slice(1, 4).map(Number)
  if (![r, g, b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) return null
  const a = Q2T_parseAlpha(rgb[4])
  return a === null ? null : { r, g, b, a }
}

function Q2T_parseRgb(color) {
  const parsed = Q2T_parseRgba(color)
  return parsed && parsed.a === 1 ? [parsed.r, parsed.g, parsed.b] : null
}

function Q2T_luminance(rgb) {
  const lin = rgb.map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

// First colour is the foreground (e.g. outline), second the opaque backdrop
// it is painted over (e.g. surface): the foreground is alpha-composited over
// the backdrop before measuring. A translucent backdrop has no known
// page-behind colour here, so it fails closed (null) instead of guessing.
function Q2T_contrastRatio(foreground, background) {
  const fg = Q2T_parseRgba(foreground)
  const bg = Q2T_parseRgba(background)
  if (!fg || !bg || bg.a !== 1) return null
  const bgRgb = [bg.r, bg.g, bg.b]
  const fgRgb = fg.a === 1
    ? [fg.r, fg.g, fg.b]
    : [fg.r, fg.g, fg.b].map((v, i) => Math.round(v * fg.a + bgRgb[i] * (1 - fg.a)))
  const [lo, hi] = [Q2T_luminance(fgRgb), Q2T_luminance(bgRgb)].sort((x, y) => x - y)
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

// Paint samples: {phase, hasRoot, hasBody, dark, light, cs}. Every meaningful
// frame is evaluated, not one sample per phase: a transient wrong-theme frame
// between checkpoints must fail. A sample with no root and no visible body is
// not a wrong-theme frame; any other sample in the wrong theme fails.
// options.finalPhase is the required endpoint ('hydrated' for the normal
// run, 'final' for the blocked-JS run; default 'hydrated'): first-frame and
// DOMContentLoaded samples alone never pass, and the two endpoints are not
// interchangeable. Truncated capture (continuous cap exhausted, reported by
// the probe via options.truncated or stamped on the final sample) fails
// closed even when every recorded frame — including the final endpoint,
// which is still recorded at the cap and checked below — is correct.
function Q2T_evaluatePaint(samples, expectedEffective, headBeforeBody, options) {
  const opts = options || {}
  const finalPhase = typeof opts.finalPhase === 'string' && opts.finalPhase ? opts.finalPhase : 'hydrated'
  const problems = []
  const seen = new Set()
  const pushProblem = (problem) => {
    if (!seen.has(problem)) { seen.add(problem); problems.push(problem) }
  }
  const list = Array.isArray(samples) ? samples : []
  const truncated = opts.truncated === true || list.some((s) => s && s.truncated === true)
  if (truncated) pushProblem('paint-capture-truncated')
  const isWrong = (s) => {
    const attr = s.dark && s.light ? 'conflict' : s.dark ? 'dark' : s.light ? 'light' : 'none'
    return attr !== expectedEffective || s.cs !== expectedEffective
  }
  if (!list.some((s) => s && s.phase === 'first-frame')) pushProblem('paint-missing-first-frame')
  if (!list.some((s) => s && s.phase === 'domcontentloaded')) pushProblem('paint-missing-domcontentloaded')
  if (!list.some((s) => s && s.phase === finalPhase)) pushProblem(`paint-missing-${finalPhase}`)
  for (const sample of list) {
    if (!sample || (!sample.hasRoot && !sample.hasBody)) continue
    if (isWrong(sample)) pushProblem(`paint-${sample.phase || 'unknown'}-wrong`)
  }
  if (headBeforeBody !== true) pushProblem('paint-head-order')
  return {
    ok: problems.length === 0,
    problems,
    sampleCount: list.length,
    truncated,
    requiredFinalPhase: finalPhase,
    reasonCode: problems[0] || null,
  }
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
    stopped: store ? !!store.stopped : null,
    truncated: store ? store.truncated === true : null,
    finalPhase: store && store.finalPhase ? store.finalPhase : null,
  }
}

// Wait predicate (serialised by Playwright): a meaningful animation frame,
// the DOMContentLoaded sample and the head-order verdict have all landed.
// DOMContentLoaded alone does not prove its animation frame has run.
// Capture exhaustion also resolves the wait: the evaluator then fails closed
// with the truncated reason instead of a generic wait timeout.
function Q2T_probeFrameEvidence() {
  const store = window.__q2tPaint || null
  if (!store || !Array.isArray(store.samples)) return false
  const hasFrame = store.samples.some((s) => s && (s.phase === 'first-frame' || s.phase === 'frame')
    && (s.hasRoot || s.hasBody))
  const hasDcl = store.samples.some((s) => s && s.phase === 'domcontentloaded')
  return (hasFrame && hasDcl && store.headBeforeBody !== null) || store.truncated === true
}

// Hydration predicate (serialised by Playwright): every theme radiogroup on
// the page has its three radios enabled. The shared control renders radios
// disabled until hydration (`disabled={!hydrated}` in learner-theme.tsx), so
// enabled radios confirm the component hydrated. Visibility is deliberately
// not required here: the landing mast control is CSS-hidden at mobile widths
// (and its mobile panel is closed) yet still hydrates and paints in theme,
// while snapshot assertions on pages claiming a visible control enforce
// visibility separately. No radiogroup at all never satisfies this.
function Q2T_probeThemeHydrated() {
  const trigger = document.querySelector('button[aria-label="ערכת צבעים"][aria-haspopup="menu"]')
  if (trigger) return !trigger.disabled
  const groups = [...document.querySelectorAll('[role="radiogroup"][aria-label="ערכת צבעים"]')]
  return groups.length > 0 && groups.every((g) => {
    const radios = [...g.querySelectorAll('[role="radio"]')]
    return radios.length === 3 && radios.every((r) => !r.disabled)
  })
}

function Q2T_stopPaintCapture(phase) {
  if (typeof window.__q2tStopPaint === 'function') {
    return window.__q2tStopPaint(phase || 'hydrated')
  }
  if (typeof window.__q2tCapturePaint === 'function') window.__q2tCapturePaint(phase || 'hydrated')
  return window.__q2tPaint && Array.isArray(window.__q2tPaint.samples) ? window.__q2tPaint.samples : []
}

// Backwards-compatible alias: stopping now captures the final sample too.
const Q2T_captureHydrated = Q2T_stopPaintCapture

// Paint-proof init script: samples root paint on every animation frame from
// the first frame until Q2T_stopPaintCapture stops it, plus DOMContentLoaded,
// and records whether the inline theme prepaint script sits in <head> before
// <body>. Continuous sampling is capped so a page that never stops cannot
// grow forever; hitting the cap sets store.truncated (stamped on the final
// sample) instead of silently dropping frames, and the evaluator fails
// closed on it. The final checkpoint is always recorded — one reserved
// sample beyond the continuous cap — so the endpoint theme is still checked
// even when the cap was reached.
function Q2T_paintInitScript() {
  // Must match Q2T_PAINT_MAX_SAMPLES in the host module: this function is
  // serialised into the page and cannot read that constant. The offline
  // actual-script test drives the exported cap and fails if they drift.
  const MAX_CONTINUOUS_SAMPLES = 1200
  const store = { samples: [], headBeforeBody: null, stopped: false, truncated: false, finalPhase: null }
  window.__q2tPaint = store
  const sampleNow = (phase) => {
    const root = document.documentElement
    return {
      phase,
      hasRoot: !!root,
      hasBody: !!document.body,
      dark: !!(root && root.hasAttribute('data-dark')),
      light: !!(root && root.hasAttribute('data-light')),
      cs: root && root.style ? (root.style.colorScheme || '') : '',
      truncated: store.truncated,
    }
  }
  const capture = (phase) => {
    if (store.stopped) return
    if (store.samples.length >= MAX_CONTINUOUS_SAMPLES) {
      store.truncated = true
      return
    }
    store.samples.push(sampleNow(phase))
  }
  window.__q2tCapturePaint = capture
  window.__q2tStopPaint = (phase) => {
    if (store.stopped) return store.samples
    store.stopped = true
    store.finalPhase = phase || 'hydrated'
    store.samples.push(sampleNow(store.finalPhase))
    return store.samples
  }
  const raf = window.requestAnimationFrame || ((cb) => setTimeout(cb, 0))
  let firstFrame = true
  const tick = () => {
    if (store.stopped || store.truncated) return
    capture(firstFrame ? 'first-frame' : 'frame')
    firstFrame = false
    if (!store.stopped && !store.truncated) raf(tick)
  }
  raf(tick)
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

// writeScreenshotBytes is a persistence seam for offline mocks only; the
// runner passes nothing and validated masked bytes are written with fs.
async function Q2T_runThemeToggleCase({ browser, installNetworkGuard, record, note, baseUrl, outDir, target, isolated, writeScreenshotBytes }) {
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

  const persistShotBytes = typeof writeScreenshotBytes === 'function'
    ? writeScreenshotBytes
    : (filePath, bytes) => fs.writeFileSync(filePath, bytes)

  // Screenshots go through the shared masking policy only: captureMaskedScreenshot
  // returns in-memory masked bytes (never a file path), and only validated
  // bytes are persisted. Any masking failure fails closed, nothing is written.
  const shot = async (page, fileName) => {
    const filePath = path.join(outDir, fileName)
    let timer
    let capture
    try {
      capture = await Promise.race([
        captureMaskedScreenshot(page, { fullPage: true }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Q2T_fail('screenshot-timeout')), Q2T_SHOT_TIMEOUT_MS) }),
      ])
    } catch (err) {
      throw err && err.q2tCode === 'screenshot-timeout' ? err : Q2T_fail('screenshot-masking')
    } finally {
      clearTimeout(timer)
    }
    const bytes = capture && capture.bytes
    const maskingStatus = capture && capture.masking && capture.masking.status
    if (!Buffer.isBuffer(bytes) || bytes.length === 0
        || (maskingStatus !== 'masked' && maskingStatus !== 'not-needed')) {
      throw Q2T_fail('screenshot-masking')
    }
    try {
      await persistShotBytes(filePath, bytes)
    } catch {
      throw Q2T_fail('screenshot-masking')
    }
    return filePath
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

  // Explicitly wait for animation-frame evidence (plus the DOMContentLoaded
  // sample) instead of assuming it ran by the time navigation resolved.
  const waitForPaintFrames = async (page) => {
    try {
      await page.waitForFunction(Q2T_probeFrameEvidence, null, { timeout: Q2T_PAINT_WAIT_MS })
    } catch {
      throw Q2T_fail('paint-missing-first-frame')
    }
  }

  // Single owner for the confirmed-hydration paint proof on every normal
  // document whose theme this case claims: fresh default, explicit-choice
  // landing navigation, login return and reload, and both legacy migration
  // documents. Confirms hydration (theme radios enabled, see
  // Q2T_probeThemeHydrated), waits for frame + DOMContentLoaded evidence,
  // stops capture with the 'hydrated' endpoint, and evaluates every
  // continuous frame of THIS document against the expected effective theme
  // before the caller moves on. Each navigation or reload is a new document
  // with its own init paint store, so samples from an already-stopped
  // earlier document are never reused here, and callers must not reseed a
  // persisted choice before calling (reseeding would mask the very
  // persistence under test). The blocked-JS context deliberately does not
  // use this helper: it keeps its separate 'final' endpoint.
  const assertPaintThroughHydration = async (page, expectedEffective) => {
    try {
      await page.waitForFunction(Q2T_probeThemeHydrated, null, { timeout: 30000 })
    } catch {
      throw Q2T_fail('control-timeout')
    }
    await waitForPaintFrames(page)
    await page.evaluate(Q2T_stopPaintCapture, 'hydrated')
    const paint = await page.evaluate(Q2T_probePaint)
    const paintEval = Q2T_evaluatePaint(paint.samples, expectedEffective, paint.headBeforeBody,
      { finalPhase: 'hydrated', truncated: paint.truncated === true })
    if (!paintEval.ok) throw Q2T_fail(paintEval.reasonCode)
    return { paint, paintEval }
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
    if (await hasThemeMenu(page)) {
      await runThemeMenuKeyboard(page)
      const inverse = Q2T_inverse(osScheme)
      await selectThemeMode(page, inverse)
      await expectSnapshot(page, {mode: inverse, systemEffective: osScheme, explicit: true})
      await page.keyboard.press('Escape')
      return {detail: 'click-only second-click outside escape tab home end arrows enter space=true', finalMode: inverse, darkShot: await shot(page, Q2T_shotName(widthCtx.width, 'menu-keyboard'))}
    }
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
    } catch (err) {
      throw err && err.q2tCode ? err : Q2T_fail('screenshot-timeout')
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

      // Fresh default document: continuous paint sampling runs until
      // hydration is confirmed, then stops and every frame is evaluated.
      const { paint, paintEval } = await assertPaintThroughHydration(page, osScheme)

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

      // Full same-origin navigation landing -> login keeps the explicit
      // inverse. Each of these is a new document with its own paint store:
      // evaluate its continuous paint through confirmed hydration against
      // the persisted inverse theme before asserting settled state. The
      // choice is never reseeded; persistence alone must carry it.
      const inverse = Q2T_inverse(osScheme)
      await gotoChecked(page, Q2T_LANDING_PATH)
      await assertPaintThroughHydration(page, inverse)
      const landingState = await page.evaluate(Q2T_probeStored)
      const landingEval = Q2T_evaluateStored(landingState, { mode: inverse, expectedEffective: inverse })
      if (!landingEval.ok) throw Q2T_fail('navigation-persistence')
      await gotoChecked(page, Q2T_LOGIN_PATH)
      await assertPaintThroughHydration(page, inverse)
      await expectSnapshot(page, { mode: inverse, systemEffective: osScheme, explicit: true })
      await page.reload({ waitUntil: 'load', timeout: Q2T_NAV_TIMEOUT_MS })
      await assertPaintThroughHydration(page, inverse)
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
      // DOMContentLoaded does not guarantee the animation frame ran: wait
      // explicitly for frame evidence, then stop and evaluate every frame.
      await waitForPaintFrames(page)
      await page.evaluate(Q2T_stopPaintCapture, 'final')
      const paint = await page.evaluate(Q2T_probePaint)
      const paintEval = Q2T_evaluatePaint(paint.samples, inverse, paint.headBeforeBody,
        { finalPhase: 'final', truncated: paint.truncated === true })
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
      // Both the initial migration document and its reload are new
      // documents: each one's continuous paint through hydration must be
      // in the migrated effective theme, not only its settled snapshot.
      await assertPaintThroughHydration(page, expectedMode)
      await expectSnapshot(page, { mode: expectedMode, systemEffective: osScheme, explicit: true })
      await page.reload({ waitUntil: 'load', timeout: Q2T_NAV_TIMEOUT_MS })
      await assertPaintThroughHydration(page, expectedMode)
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
  Q2T_parseRgba,
  Q2T_contrastRatio,
  Q2T_PAINT_WAIT_MS,
  Q2T_PAINT_MAX_SAMPLES,
  Q2T_expectedAfterKey,
  Q2T_evaluateSnapshot,
  Q2T_evaluateStored,
  Q2T_evaluateFocus,
  Q2T_evaluatePaint,
  Q2T_probeNative,
  Q2T_probeStored,
  Q2T_probeFocus,
  Q2T_probePaint,
  Q2T_probeFrameEvidence,
  Q2T_probeThemeHydrated,
  Q2T_stopPaintCapture,
  Q2T_captureHydrated,
  Q2T_paintInitScript,
  Q2T_seedInitScript,
  Q2T_runThemeToggleCase,
}
