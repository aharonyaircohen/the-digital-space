'use strict'
// Offline mock tests for the theme-toggle QA case. Synthetic state only:
// a fake browser/page drives the real module orchestration and the real
// exported evaluators (no second implementation of the expected logic).
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const q2t = require('./q2-theme-toggle.cjs')
const helper = require('./theme-icon-only.cjs')

const STAGING = 'https://course-hub-private-preview.onrender.com'

// ---------- pure evaluator contracts ----------

test('origin guard accepts only exact staging or http loopback', () => {
  assert.equal(q2t.Q2T_allowedOrigin(`${STAGING}/login`), STAGING)
  assert.equal(q2t.Q2T_allowedOrigin('http://localhost:3000'), 'http://localhost:3000')
  assert.equal(q2t.Q2T_allowedOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000')
  for (const bad of [
    'https://gameofcreation.tech',
    'https://other.onrender.com',
    'https://localhost:3000',
    'http://user@localhost:3000',
    'not-a-url',
  ]) {
    assert.throws(() => q2t.Q2T_allowedOrigin(bad), /origin/, `refused ${bad}`)
  }
})

test('request guard is same-origin GET-only and blocks forbidden courses', () => {
  assert.equal(q2t.Q2T_isAllowedRequest(`${STAGING}/login`, 'GET', STAGING), true)
  assert.equal(q2t.Q2T_isAllowedRequest(`${STAGING}/login`, 'POST', STAGING), false)
  assert.equal(q2t.Q2T_isAllowedRequest(`${STAGING}/login`, 'DELETE', STAGING), false)
  assert.equal(q2t.Q2T_isAllowedRequest('https://evil.example/login', 'GET', STAGING), false)
  assert.equal(q2t.Q2T_isForbiddenPath('/learn/17530'), true)
  assert.equal(q2t.Q2T_isForbiddenPath('/learn/17532/4'), true)
  assert.equal(q2t.Q2T_isForbiddenPath('/learn/2'), true)
  assert.equal(q2t.Q2T_isForbiddenPath('/learn/20'), false)
  assert.equal(q2t.Q2T_isAllowedRequest(`${STAGING}/learn/2`, 'GET', STAGING), false)
})

test('keyboard mapping wraps in RTL order', () => {
  assert.equal(q2t.Q2T_expectedAfterKey('system', 'ArrowLeft'), 'light')
  assert.equal(q2t.Q2T_expectedAfterKey('light', 'ArrowRight'), 'system')
  assert.equal(q2t.Q2T_expectedAfterKey('system', 'ArrowDown'), 'light')
  assert.equal(q2t.Q2T_expectedAfterKey('system', 'ArrowUp'), 'dark')
  assert.equal(q2t.Q2T_expectedAfterKey('dark', 'ArrowLeft'), 'system')
  assert.equal(q2t.Q2T_expectedAfterKey('dark', 'End'), 'dark')
  assert.equal(q2t.Q2T_expectedAfterKey('dark', 'Home'), 'system')
  assert.equal(q2t.Q2T_expectedAfterKey('dark', 'Enter'), null)
})

test('contrast ratio parses rgb/hex and rejects junk', () => {
  assert.equal(q2t.Q2T_contrastRatio('#000000', '#ffffff'), 21)
  assert.equal(q2t.Q2T_contrastRatio('rgb(10, 20, 30)', 'rgb(10,20,30)'), 1)
  assert.equal(q2t.Q2T_contrastRatio('nope', '#ffffff'), null)
})

test('contrast ratio composites alpha over the backdrop instead of discarding it', () => {
  // Fully transparent black over white paints white: contrast 1, never 21.
  assert.equal(q2t.Q2T_contrastRatio('rgba(0, 0, 0, 0)', '#ffffff'), 1)
  assert.equal(q2t.Q2T_contrastRatio('transparent', '#ffffff'), 1)
  assert.equal(q2t.Q2T_contrastRatio('#00000000', '#ffffff'), 1)
  // Faint alpha is measured as composited, not as opaque black.
  const faint = q2t.Q2T_contrastRatio('rgba(0, 0, 0, 0.1)', '#ffffff')
  assert.ok(faint !== null && faint < 2, `faint alpha contrast=${faint}`)
  const half = q2t.Q2T_contrastRatio('rgba(0, 0, 0, 0.5)', '#ffffff')
  assert.ok(half !== null && half >= 3 && half < 5, `half alpha contrast=${half}`)
  assert.equal(q2t.Q2T_contrastRatio('rgb(0 0 0 / 50%)', '#ffffff'), half)
  const hexHalf = q2t.Q2T_contrastRatio('#00000080', '#ffffff')
  assert.ok(hexHalf !== null && hexHalf >= 3.9 && hexHalf <= 4.1, `hex alpha contrast=${hexHalf}`)
  // A translucent backdrop has no known behind-colour here: fail closed.
  assert.equal(q2t.Q2T_contrastRatio('#ffffff', 'rgba(0, 0, 0, 0.5)'), null)
  assert.equal(q2t.Q2T_parseRgb('rgba(0, 0, 0, 0.5)'), null)
  assert.deepEqual(q2t.Q2T_parseRgba('rgb(0 0 0 / 50%)'), { r: 0, g: 0, b: 0, a: 0.5 })
  assert.equal(q2t.Q2T_contrastRatio('rgba(0, 0, 0, 51)', '#ffffff'), null)
})

test('hydration probe requires enabled radios in every group, visibility irrelevant', () => {
  // Radios render disabled until hydration; a CSS-hidden control (landing
  // mast at mobile widths) still hydrates and must satisfy the probe, while
  // no group, SSR-disabled radios, or a short group never do.
  const group = (flags) => ({ querySelectorAll: () => flags.map((disabled) => ({ disabled })) })
  const original = globalThis.document
  try {
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [] }
    assert.equal(q2t.Q2T_probeThemeHydrated(), false, 'no radiogroup is not hydrated')
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [group([true, true, true])] }
    assert.equal(q2t.Q2T_probeThemeHydrated(), false, 'SSR disabled radios are not hydrated')
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [group([false, false, false])] }
    assert.equal(q2t.Q2T_probeThemeHydrated(), true, 'enabled radios confirm hydration')
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [group([false, false, false]), group([true, false, false])] }
    assert.equal(q2t.Q2T_probeThemeHydrated(), false, 'every group must be enabled')
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [group([false, false])] }
    assert.equal(q2t.Q2T_probeThemeHydrated(), false, 'a short group is not ready')
  } finally {
    if (original === undefined) delete globalThis.document
    else globalThis.document = original
  }
})

test('paint evaluator distinguishes missing frame, pre-root frame and wrong frame', () => {
  const good = (phase) => ({ phase, hasRoot: true, hasBody: true, dark: true, light: false, cs: 'dark' })
  assert.equal(q2t.Q2T_evaluatePaint([good('first-frame'), good('domcontentloaded'), good('hydrated')], 'dark', true).ok, true)

  const missing = q2t.Q2T_evaluatePaint([good('domcontentloaded')], 'dark', true)
  assert.equal(missing.ok, false)
  assert.ok(missing.problems.includes('paint-missing-first-frame'))

  const preRoot = { phase: 'first-frame', hasRoot: false, hasBody: false, dark: false, light: false, cs: '' }
  const withPreRoot = q2t.Q2T_evaluatePaint([preRoot, good('domcontentloaded'), good('hydrated')], 'dark', true)
  assert.equal(withPreRoot.ok, true, 'root-not-yet-created with no visible body is not a wrong-theme frame')

  const bodyWrong = { phase: 'first-frame', hasRoot: false, hasBody: true, dark: false, light: false, cs: '' }
  const wrong = q2t.Q2T_evaluatePaint([bodyWrong, good('domcontentloaded')], 'dark', true)
  assert.equal(wrong.ok, false)
  assert.ok(wrong.problems.includes('paint-first-frame-wrong'))

  const wrongDcl = { ...good('domcontentloaded'), dark: false, light: true, cs: 'light' }
  assert.ok(q2t.Q2T_evaluatePaint([good('first-frame'), wrongDcl], 'dark', true).problems.includes('paint-domcontentloaded-wrong'))
  assert.ok(q2t.Q2T_evaluatePaint([good('first-frame')], 'dark', false).problems.includes('paint-head-order'))
})

test('paint evaluator fails on any wrong intermediate or duplicate frame, not only checkpoints', () => {
  const good = (phase) => ({ phase, hasRoot: true, hasBody: true, dark: true, light: false, cs: 'dark' })
  const wrong = (phase) => ({ phase, hasRoot: true, hasBody: true, dark: false, light: true, cs: 'light' })
  const transient = q2t.Q2T_evaluatePaint(
    [good('first-frame'), wrong('frame'), good('frame'), good('domcontentloaded'), good('hydrated')], 'dark', true)
  assert.equal(transient.ok, false)
  assert.ok(transient.problems.includes('paint-frame-wrong'), JSON.stringify(transient))

  const duplicate = q2t.Q2T_evaluatePaint(
    [good('first-frame'), wrong('first-frame'), good('domcontentloaded')], 'dark', true)
  assert.equal(duplicate.ok, false)
  assert.ok(duplicate.problems.includes('paint-first-frame-wrong'))

  const afterHydrated = q2t.Q2T_evaluatePaint(
    [good('first-frame'), good('domcontentloaded'), good('hydrated'), wrong('frame')], 'dark', true)
  assert.equal(afterHydrated.ok, false)
  assert.ok(afterHydrated.problems.includes('paint-frame-wrong'))

  const allGood = q2t.Q2T_evaluatePaint(
    [good('first-frame'), good('frame'), good('frame'), good('domcontentloaded'), good('hydrated')], 'dark', true)
  assert.equal(allGood.ok, true, JSON.stringify(allGood.problems))
})

// ---------- actual paint init script (synthetic rAF/document in a vm) ----------
//
// The real Q2T_paintInitScript / stop / probe functions are serialised into a
// vm context with a controlled requestAnimationFrame queue and document, the
// same way Playwright serialises them into a page. Driving the exported cap
// here (rather than a copy of the literal) also fails if the in-page cap and
// Q2T_PAINT_MAX_SAMPLES ever drift apart.
function runActualPaintScript(initialTheme) {
  let theme = initialTheme
  const root = {
    style: { colorScheme: initialTheme },
    hasAttribute(name) { return name === `data-${theme}` },
  }
  const listeners = {}
  const rafQueue = []
  const themeScript = {
    textContent: 'window.__tdspaceThemeRuntime = true',
    compareDocumentPosition() { return 4 },
  }
  const sandbox = {
    window: {
      requestAnimationFrame(cb) { rafQueue.push(cb); return rafQueue.length },
    },
    document: {
      documentElement: root,
      head: { querySelectorAll: () => [themeScript] },
      body: {},
      addEventListener(type, cb) { listeners[type] = cb },
    },
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    setTimeout,
    clearTimeout,
  }
  vm.createContext(sandbox)
  const runInPage = (fn, arg) => vm.runInContext(
    arg === undefined ? `(${fn.toString()})()` : `(${fn.toString()})(${JSON.stringify(arg)})`,
    sandbox)
  runInPage(q2t.Q2T_paintInitScript)
  return {
    store: () => sandbox.window.__q2tPaint,
    setTheme(next) { theme = next; root.style.colorScheme = next },
    driveFrame() {
      const cb = rafQueue.shift()
      if (cb) cb()
      return !!cb
    },
    pendingFrames: () => rafQueue.length,
    fireDomContentLoaded() { if (listeners.DOMContentLoaded) listeners.DOMContentLoaded() },
    stop(phase) { return runInPage(q2t.Q2T_stopPaintCapture, phase) },
    probe() { return runInPage(q2t.Q2T_probePaint) },
    frameEvidence() { return runInPage(q2t.Q2T_probeFrameEvidence) },
  }
}

function driveActualPaintToCap(paint) {
  const cap = q2t.Q2T_PAINT_MAX_SAMPLES
  let guard = cap + 10
  while (paint.store().samples.length < cap && guard-- > 0) {
    assert.equal(paint.driveFrame(), true, 'a frame callback is pending while filling to the cap')
  }
  assert.equal(paint.store().samples.length, cap, 'continuous capture fills exactly to the exported cap')
  // The pending tick now attempts one frame beyond the cap.
  paint.driveFrame()
  assert.equal(paint.store().truncated, true, 'attempting a frame past the cap marks capture truncated')
  assert.equal(paint.pendingFrames(), 0, 'the frame loop stops at exhaustion')
}

test('actual paint script: normal run requires the hydrated endpoint, blocked run requires final', () => {
  const normal = runActualPaintScript('light')
  normal.driveFrame()
  normal.driveFrame()
  normal.fireDomContentLoaded()
  const beforeStop = normal.probe()
  assert.equal(beforeStop.truncated, false)
  assert.equal(beforeStop.headBeforeBody, true)
  const premature = q2t.Q2T_evaluatePaint(beforeStop.samples, 'light', beforeStop.headBeforeBody,
    { finalPhase: 'hydrated', truncated: beforeStop.truncated === true })
  assert.equal(premature.ok, false)
  assert.ok(premature.problems.includes('paint-missing-hydrated'), JSON.stringify(premature.problems))

  normal.stop('hydrated')
  const hydratedPaint = normal.probe()
  assert.equal(hydratedPaint.stopped, true)
  assert.equal(hydratedPaint.finalPhase, 'hydrated')
  assert.equal(hydratedPaint.samples[hydratedPaint.samples.length - 1].phase, 'hydrated')
  assert.equal(q2t.Q2T_evaluatePaint(hydratedPaint.samples, 'light', hydratedPaint.headBeforeBody,
    { finalPhase: 'hydrated', truncated: hydratedPaint.truncated === true }).ok, true)
  const wrongEndpoint = q2t.Q2T_evaluatePaint(hydratedPaint.samples, 'light', hydratedPaint.headBeforeBody,
    { finalPhase: 'final', truncated: hydratedPaint.truncated === true })
  assert.equal(wrongEndpoint.ok, false)
  assert.ok(wrongEndpoint.problems.includes('paint-missing-final'), JSON.stringify(wrongEndpoint.problems))

  const blocked = runActualPaintScript('light')
  blocked.driveFrame()
  blocked.fireDomContentLoaded()
  blocked.stop('final')
  const finalPaint = blocked.probe()
  assert.equal(finalPaint.finalPhase, 'final')
  assert.equal(q2t.Q2T_evaluatePaint(finalPaint.samples, 'light', finalPaint.headBeforeBody,
    { finalPhase: 'final', truncated: finalPaint.truncated === true }).ok, true)
  const missingHydrated = q2t.Q2T_evaluatePaint(finalPaint.samples, 'light', finalPaint.headBeforeBody,
    { finalPhase: 'hydrated', truncated: finalPaint.truncated === true })
  assert.equal(missingHydrated.ok, false)
  assert.ok(missingHydrated.problems.includes('paint-missing-hydrated'), JSON.stringify(missingHydrated.problems))
})

test('actual paint script: cap exhaustion cannot pass, and the final endpoint is still checked at the cap', () => {
  const cap = q2t.Q2T_PAINT_MAX_SAMPLES

  // Wrong theme only after the cap: the final sample must still be recorded
  // (one reserved slot past the continuous cap) and reported wrong, and the
  // truncated capture must fail regardless.
  const wrongFinal = runActualPaintScript('light')
  wrongFinal.driveFrame()
  wrongFinal.fireDomContentLoaded()
  driveActualPaintToCap(wrongFinal)
  assert.equal(wrongFinal.store().samples.length, cap)
  wrongFinal.setTheme('dark')
  wrongFinal.stop('hydrated')
  const wrongPaint = wrongFinal.probe()
  assert.equal(wrongPaint.truncated, true)
  assert.equal(wrongPaint.samples.length, cap + 1, 'bounded: continuous cap plus the reserved final sample')
  const wrongLast = wrongPaint.samples[wrongPaint.samples.length - 1]
  assert.equal(wrongLast.phase, 'hydrated')
  assert.equal(wrongLast.dark, true)
  assert.equal(wrongLast.truncated, true, 'final sample carries the truncation stamp')
  const wrongEval = q2t.Q2T_evaluatePaint(wrongPaint.samples, 'light', wrongPaint.headBeforeBody,
    { finalPhase: 'hydrated', truncated: wrongPaint.truncated === true })
  assert.equal(wrongEval.ok, false)
  assert.ok(wrongEval.problems.includes('paint-capture-truncated'), JSON.stringify(wrongEval.problems))
  assert.ok(wrongEval.problems.includes('paint-hydrated-wrong'),
    `final endpoint checked even at the cap: ${JSON.stringify(wrongEval.problems)}`)
  // The evidence is self-describing: even a bare 3-argument evaluation of the
  // actual samples fails closed on the stamped final sample.
  const bareEval = q2t.Q2T_evaluatePaint(wrongPaint.samples, 'light', wrongPaint.headBeforeBody)
  assert.equal(bareEval.ok, false)
  assert.ok(bareEval.problems.includes('paint-capture-truncated'), JSON.stringify(bareEval.problems))

  // Correct theme through exhaustion and at the final endpoint: still fails,
  // solely because continuous capture was truncated.
  const correctFinal = runActualPaintScript('dark')
  correctFinal.driveFrame()
  correctFinal.fireDomContentLoaded()
  driveActualPaintToCap(correctFinal)
  correctFinal.stop('hydrated')
  const correctPaint = correctFinal.probe()
  assert.equal(correctPaint.samples.length, cap + 1)
  const correctEval = q2t.Q2T_evaluatePaint(correctPaint.samples, 'dark', correctPaint.headBeforeBody,
    { finalPhase: 'hydrated', truncated: correctPaint.truncated === true })
  assert.equal(correctEval.ok, false)
  assert.ok(correctEval.problems.includes('paint-capture-truncated'), JSON.stringify(correctEval.problems))
  assert.equal(correctEval.problems.includes('paint-hydrated-wrong'), false,
    'final theme itself was correct; exhaustion alone fails the run')
})

test('actual paint script: exhaustion before DOMContentLoaded resolves the frame wait and fails closed', () => {
  const paint = runActualPaintScript('light')
  driveActualPaintToCap(paint)
  assert.equal(paint.store().headBeforeBody, null)
  assert.equal(paint.frameEvidence(), true, 'truncation resolves the wait so the evaluator can fail with its reason')
  paint.stop('hydrated')
  const probed = paint.probe()
  const evaluation = q2t.Q2T_evaluatePaint(probed.samples, 'light', probed.headBeforeBody,
    { finalPhase: 'hydrated', truncated: probed.truncated === true })
  assert.equal(evaluation.ok, false)
  assert.ok(evaluation.problems.includes('paint-capture-truncated'), JSON.stringify(evaluation.problems))
  assert.ok(evaluation.problems.includes('paint-missing-domcontentloaded'), JSON.stringify(evaluation.problems))
})

// ---------- fake browser ----------

class FakeLocator {
  constructor(page, selector) { this.page = page; this.selector = selector }
  async count() { return this.selector.includes('aria-haspopup="menu"') ? 0 : 1 }
  first() { return this }
  filter() { return this }
  locator() { return new FakeLocator(this.page, 'nested') }
  async evaluateAll() {
    // Real captureMaskedScreenshot inspect: an invalid region must fail it.
    return this.page.scenario.invalidMaskRegion ? [{ x: 0, y: 0, width: 0, height: 0 }] : []
  }
  modeFromSelector() {
    const modeMatch = this.selector.match(/data-theme-mode="(\w+)"/)
    if (modeMatch) return modeMatch[1]
    if (this.selector.includes('aria-checked="true"')) return this.page.state.mode
    return null
  }
  async waitFor() {
    if (this.page.scenario.missingControl) throw new Error('locator timeout')
  }
  async focus() {
    await this.focusMode(this.modeFromSelector())
  }
  async focusMode(mode) {
    if (mode) this.page.state.focusMode = mode
  }
  async click() {
    const mode = this.modeFromSelector()
    if (mode && this.page.scenario.clickWorks !== false) {
      const s = this.page.state
      s.mode = mode; s.stored = mode; s.cookie = mode; s.focusMode = mode
    }
  }
}

class FakePage {
  constructor(ctx) {
    this.ctx = ctx
    this.scenario = ctx.scenario
    this.state = null
    this.url = 'about:blank'
    this.samples = []
    this.keyboardLog = []
    this.mediaLog = []
    this.closed = false
    this.paintGenerated = false
    this.paintTruncated = false
    this.framePending = false
    this.documentIndex = -1
    this.screenshotCalls = []
  }

  ensureState() {
    if (this.state) return
    const os = this.ctx.colorScheme
    const cookieMode = this.ctx.cookies['tdspace-theme'] || null
    let seedMode = null
    if (this.ctx.seedInitArg) seedMode = this.ctx.seedInitArg.replace(/"/g, '')
    const mode = cookieMode || seedMode || 'system'
    const explicit = mode !== 'system'
    this.state = {
      os,
      mode,
      stored: explicit ? mode : null,
      cookie: explicit ? mode : null,
      focusMode: null,
    }
  }

  effective() {
    this.ensureState()
    return this.state.mode === 'system' ? this.state.os : this.state.mode
  }

  sample(phase, eff) {
    return { phase, hasRoot: true, hasBody: true, dark: eff === 'dark', light: eff === 'light', cs: eff }
  }

  generatePaint() {
    if (this.paintGenerated) return
    this.paintGenerated = true
    const eff = this.effective()
    const opposite = eff === 'dark' ? 'light' : 'dark'
    // Per-document injection: a transient wrong frame only on the listed
    // document indexes (0 = first load of the page, then each later
    // navigation/reload). This proves a later document's own paint store is
    // evaluated, not the already-stopped samples of an earlier document.
    const paintMode = Array.isArray(this.scenario.wrongIntermediateDocuments)
      && this.scenario.wrongIntermediateDocuments.includes(this.documentIndex)
      ? 'wrong-intermediate'
      : this.scenario.paintMode
    if (paintMode === 'missing-first' || paintMode === 'frame-never') {
      this.samples = [this.sample('domcontentloaded', eff)]
    } else if (paintMode === 'delayed-frame') {
      this.samples = [this.sample('domcontentloaded', eff)]
      this.framePending = true
    } else if (paintMode === 'wrong-first') {
      this.samples = [this.sample('first-frame', opposite), this.sample('domcontentloaded', eff)]
    } else if (paintMode === 'wrong-dcl') {
      this.samples = [this.sample('first-frame', eff), this.sample('domcontentloaded', opposite)]
    } else if (paintMode === 'exhausted') {
      // Every recorded frame (and the stop-added final) is in the right
      // theme, but continuous capture hit its cap: must still fail closed.
      this.paintTruncated = true
      this.samples = [this.sample('first-frame', eff), this.sample('frame', eff), this.sample('domcontentloaded', eff)]
    } else if (paintMode === 'wrong-intermediate') {
      this.samples = [
        this.sample('first-frame', eff),
        this.sample('frame', opposite),
        this.sample('frame', eff),
        this.sample('domcontentloaded', eff),
      ]
    } else {
      this.samples = [this.sample('first-frame', eff), this.sample('frame', eff), this.sample('domcontentloaded', eff)]
    }
  }

  // Each navigation/reload is a new document with its own paint store:
  // samples (and truncation/pending-frame state) from the previous document
  // are discarded, exactly as the in-page init script is re-run per document.
  beginDocument() {
    this.documentIndex += 1
    this.samples = []
    this.paintGenerated = false
    this.paintTruncated = false
    this.framePending = false
    this.generatePaint()
  }

  async goto(url) {
    if (this.scenario.gotoThrows) throw new Error('navigation exploded')
    this.url = url
    this.ensureState()
    this.beginDocument()
    // Paint-blocked contexts register a second route handler; drive it with a
    // synthetic Next JS request so its blocked counter/path is really exercised.
    if (this.ctx.routes.length > 1) {
      const handler = this.ctx.routes[this.ctx.routes.length - 1].handler
      const origin = new URL(url).origin
      await handler({
        request: () => ({ url: () => `${origin}/_next/static/chunk.js`, method: () => 'GET' }),
        abort: async () => {},
        fallback: async () => {},
        continue: async () => {},
      })
    }
    const statusCode = this.scenario.status ?? 200
    return { status: () => statusCode }
  }

  async reload() {
    this.ensureState()
    this.beginDocument()
    return { status: () => 200 }
  }
  async waitForLoadState() {}
  async waitForTimeout() {}
  async emulateMedia({ colorScheme }) {
    this.ensureState()
    this.state.os = colorScheme
    this.mediaLog.push(colorScheme)
  }
  async waitForFunction(fn) {
    if (this.scenario.missingControl) throw new Error('wait timeout')
    if (fn && fn.name === 'Q2T_probeFrameEvidence') {
      if (this.scenario.paintMode === 'delayed-frame' && this.framePending) {
        this.framePending = false
        const eff = this.effective()
        this.samples.push(this.sample('first-frame', eff), this.sample('frame', eff))
      }
      const hasDcl = this.samples.some((s) => s.phase === 'domcontentloaded')
      const hasFrame = this.samples.some((s) => (s.phase === 'first-frame' || s.phase === 'frame') && (s.hasRoot || s.hasBody))
      if (!(hasDcl && hasFrame)) throw new Error('frame wait timeout')
    }
  }

  snapshot() {
    this.ensureState()
    const s = this.state
    const eff = this.effective()
    return {
      attr: this.scenario.snapshotAttr ?? eff,
      stored: this.scenario.snapshotStored !== undefined ? this.scenario.snapshotStored : s.stored,
      cookie: this.scenario.snapshotCookie !== undefined ? this.scenario.snapshotCookie : s.cookie,
      groups: [{
        radios: helper.MODES.map((mode) => ({
          mode,
          checked: mode === s.mode,
          ariaLabel: (this.scenario.ariaLabelOverride && this.scenario.ariaLabelOverride[mode])
            ?? helper.expectedName(mode, s.mode),
          title: helper.LABELS[mode],
          text: '',
          width: this.scenario.radioWidth ?? 52,
          height: this.scenario.radioHeight ?? 52,
          visible: true,
          disabled: !!this.scenario.disabled,
        })),
      }],
    }
  }

  focusState() {
    this.ensureState()
    const s = this.state
    const inside = !!(s.focusMode && s.focusMode !== 'outside')
    return {
      insideGroup: inside,
      activeMode: inside ? s.focusMode : null,
      checkedMode: s.mode,
      tabStops: helper.MODES.map((mode) => ({ mode, tabIndex: mode === s.mode ? 0 : -1 })),
      focusVisible: this.scenario.focusVisible ?? inside,
      outlineStyle: this.scenario.outlineStyle ?? 'solid',
      outlineWidth: this.scenario.outlineWidth ?? 3,
      outlineColor: this.scenario.outlineColor ?? (this.effective() === 'dark' ? 'rgb(244, 195, 125)' : 'rgb(75, 68, 184)'),
      surfaceColor: this.scenario.surfaceColor ?? (this.effective() === 'dark' ? 'rgb(23, 22, 56)' : 'rgb(243, 240, 247)'),
      groupCount: 1,
    }
  }

  async evaluate(fn, arg) {
    this.ensureState()
    switch (fn && fn.name) {
      case 'Q2T_probeNative': {
        const eff = this.effective()
        return { inline: eff, computed: eff, osDark: this.state.os === 'dark' }
      }
      case 'Q2T_probeStored': {
        const eff = this.effective()
        return { attr: eff, inline: eff, computed: eff, stored: this.state.stored, cookie: this.state.cookie }
      }
      case 'Q2T_probeFocus':
        return this.focusState()
      case 'Q2T_probePaint':
        return {
          samples: this.samples,
          headBeforeBody: this.scenario.headBeforeBody ?? true,
          stopped: true,
          truncated: !!this.paintTruncated,
          finalPhase: this.samples.length ? this.samples[this.samples.length - 1].phase : null,
        }
      case 'Q2T_captureHydrated':
      case 'Q2T_stopPaintCapture':
        this.samples.push(this.sample(arg || 'hydrated', this.effective()))
        return this.samples
      default:
        if (arg && arg.storageKey) return this.snapshot()
        throw new Error(`unexpected evaluate ${fn && fn.name}`)
    }
  }

  keyboard = {
    press: async (key) => {
      this.ensureState()
      this.keyboardLog.push(key)
      const s = this.state
      const sc = this.scenario
      if (key === 'Tab') {
        if (s.focusMode && s.focusMode !== 'outside') s.focusMode = 'outside'
        else if (sc.tabReentry !== false) s.focusMode = s.mode
      } else if (key === 'Shift+Tab') {
        if (s.focusMode && s.focusMode !== 'outside') s.focusMode = 'outside'
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
        const from = helper.MODES.includes(s.focusMode) ? s.focusMode : s.mode
        const next = q2t.Q2T_expectedAfterKey(from, key)
        if (next) {
          s.focusMode = next
          if (sc.arrowsSelect !== false) { s.mode = next; s.stored = next; s.cookie = next }
        }
      } else if (key === 'Enter') {
        if (helper.MODES.includes(s.focusMode) && sc.enterWorks !== false) {
          s.mode = s.focusMode; s.stored = s.mode; s.cookie = s.mode
        }
      } else if (key === 'Space') {
        if (helper.MODES.includes(s.focusMode) && sc.spaceWorks !== false) {
          s.mode = s.focusMode; s.stored = s.mode; s.cookie = s.mode
        }
      }
    },
  }

  locator(selector) { return new FakeLocator(this, selector) }
  async screenshot(options) {
    this.screenshotCalls.push(options || {})
    if (this.scenario.screenshotThrows) throw new Error('synthetic screenshot explosion')
    return Buffer.from('synthetic-masked-png-bytes')
  }
  async close() { this.closed = true }
}

class FakeContext {
  constructor(browser, opts) {
    this.browser = browser
    this.opts = opts
    this.colorScheme = opts.colorScheme
    this.scenario = browser.scenarioFactory(browser.created)
    this.cookies = {}
    this.seedInitArg = null
    this.routes = []
    this.guardScope = null
    this.pages = []
    this.closeCalls = 0
  }
  async addInitScript(fn, arg) {
    if (typeof arg === 'string') this.seedInitArg = arg
  }
  async addCookies(cookies) {
    for (const c of cookies) this.cookies[c.name] = c.value
  }
  async route(pattern, handler) { this.routes.push({ pattern, handler }) }
  async newPage() {
    const page = new FakePage(this)
    this.pages.push(page)
    return page
  }
  async close() { this.closeCalls += 1 }
}

class FakeBrowser {
  constructor(scenarioFactory) {
    this.scenarioFactory = scenarioFactory
    this.created = 0
    this.contexts = []
  }
  async newContext(opts) {
    const ctx = new FakeContext(this, opts)
    this.created += 1
    this.contexts.push(ctx)
    return ctx
  }
}

async function runHarness(scenarioFactory, overrides = {}) {
  const records = []
  const shots = []
  const writes = []
  const browser = new FakeBrowser(scenarioFactory)
  const ok = await q2t.Q2T_runThemeToggleCase({
    browser,
    installNetworkGuard: async (ctx, scope) => { ctx.guardScope = scope },
    record: (entry) => records.push(entry),
    note: () => {},
    // Persistence seam only: bytes come from the real captureMaskedScreenshot
    // over the fake page, and are recorded instead of written to disk.
    writeScreenshotBytes: async (filePath, bytes) => { writes.push({ filePath, bytes }); shots.push(filePath) },
    redact: String,
    baseUrl: overrides.baseUrl ?? STAGING,
    outDir: '/unused-out',
    target: overrides.target ?? 'staging',
    isolated: overrides.isolated ?? true,
  })
  return { ok, records, shots, writes, browser }
}

const goodFactory = () => ({})

test('lifecycle: full good run passes, closes everything, uses real keys and screenshots', async () => {
  const { ok, records, shots, writes, browser } = await runHarness(goodFactory)
  assert.equal(ok, true, JSON.stringify(records.filter((r) => !r.ok)))
  assert.ok(records.length >= 12, `records=${records.length}`)
  assert.ok(records.every((r) => r.ok))
  assert.equal(browser.created, 12)
  for (const ctx of browser.contexts) {
    assert.ok(ctx.closeCalls >= 1, 'context closed in finally')
    assert.equal(ctx.opts.serviceWorkers, 'block')
    for (const page of ctx.pages) assert.equal(page.closed, true, 'page closed')
  }
  const widths = new Set(browser.contexts.map((c) => c.opts.viewport.width))
  assert.deepEqual([...widths].sort((a, b) => a - b), [390, 1280])
  assert.ok(shots.some((s) => s.includes('q2t-390-') && s.includes('focus')))
  assert.ok(shots.some((s) => s.includes('q2t-1280-') && s.includes('dark')))
  const firstMainPage = browser.contexts[0].pages[0]
  for (const key of ['Tab', 'Shift+Tab', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', 'Space']) {
    assert.ok(firstMainPage.keyboardLog.includes(key), `pressed ${key}`)
  }
  assert.ok(firstMainPage.mediaLog.includes('dark'), 'OS flip recorded')
  // Every persisted screenshot is validated masked bytes from
  // captureMaskedScreenshot: no direct page.screenshot({path}) write anywhere.
  assert.ok(writes.length > 0 && writes.every((w) => Buffer.isBuffer(w.bytes) && w.bytes.length > 0))
  const shotCalls = browser.contexts.flatMap((c) => c.pages.flatMap((p) => p.screenshotCalls || []))
  assert.ok(shotCalls.length > 0, 'masked screenshot capture was used')
  for (const call of shotCalls) {
    assert.equal('path' in call, false, 'masked capture never receives a file path')
    assert.equal(call.maskColor, '#000000')
    assert.ok(Array.isArray(call.mask) && call.mask.length > 0, 'mask locators passed')
  }
})

test('delayed frame evidence is waited for instead of failing at DOMContentLoaded', async () => {
  const { ok, records } = await runHarness(() => ({ paintMode: 'delayed-frame' }))
  assert.equal(ok, true, JSON.stringify(records.filter((r) => !r.ok)))
})

// Persisted-choice hydration paint: the fresh default document is good and
// ONLY a later document (explicit opposite-OS choice) carries a transient
// wrong-theme frame. Context order per width is main-light, main-dark,
// blocked-light, blocked-dark, legacy-conflict, legacy-quoted, so main
// contexts are created%6 in {0,1} and legacy contexts are {4,5}. Main
// documents: 0 fresh login, 1 landing, 2 login return, 3 reload.
for (const [label, documentIndex] of [['landing navigation', 1], ['login return', 2], ['reload', 3]]) {
  test(`lifecycle failure: wrong intermediate frame only on explicit ${label} document fails at both widths/OS`, async () => {
    const { ok, records } = await runHarness((created) =>
      [0, 1].includes(created % 6) ? { wrongIntermediateDocuments: [documentIndex] } : {})
    assert.equal(ok, false, `wrong frame on ${label} must fail closed`)
    for (const width of [390, 1280]) {
      for (const os of ['light', 'dark']) {
        assert.ok(
          records.some((r) => !r.ok && r.detail.includes('reason=paint-frame-wrong')
            && r.detail.includes(`width=${width} os=${os}`)),
          `${label}: expected paint-frame-wrong for width=${width} os=${os}, got ${JSON.stringify(records.filter((r) => !r.ok).map((r) => r.detail))}`)
        // The fresh default document itself passed its paint proof, so the
        // failure is attributable to the later persisted-choice document.
        assert.ok(
          records.some((r) => r.ok && r.name === 'theme-toggle paint'
            && r.detail.includes(`width=${width} os=${os} expected=${os}`)),
          `${label}: fresh paint for width=${width} os=${os} should have passed first`)
      }
    }
  })
}

// Legacy documents: 0 initial login (conflict/quoted migration), 1 reload.
for (const [label, documentIndex] of [['initial legacy load', 0], ['legacy reload', 1]]) {
  test(`lifecycle failure: wrong intermediate frame only on ${label} document fails at both widths/kinds`, async () => {
    const { ok, records } = await runHarness((created) =>
      [4, 5].includes(created % 6) ? { wrongIntermediateDocuments: [documentIndex] } : {})
    assert.equal(ok, false, `wrong frame on ${label} must fail closed`)
    for (const width of [390, 1280]) {
      for (const [kindName, os] of [['legacy conflict', 'light'], ['legacy quoted migration', 'dark']]) {
        assert.ok(
          records.some((r) => !r.ok && r.name.includes(kindName)
            && r.detail.includes('reason=paint-frame-wrong')
            && r.detail.includes(`width=${width} os=${os}`)),
          `${label}: expected paint-frame-wrong for ${kindName} width=${width} os=${os}, got ${JSON.stringify(records.filter((r) => !r.ok).map((r) => `${r.name} ${r.detail}`))}`)
      }
    }
  })
}

test('read-only route handler aborts writes, foreign origins and forbidden courses', async () => {
  const { browser } = await runHarness(goodFactory)
  const handler = browser.contexts[0].routes[0].handler
  const decide = async (url, method) => {
    let action = null
    await handler({
      request: () => ({ url: () => url, method: () => method }),
      abort: async () => { action = 'abort' },
      fallback: async () => { action = 'fallback' },
      continue: async () => { action = 'continue' },
    })
    return action
  }
  assert.equal(await decide(`${STAGING}/login`, 'GET'), 'fallback')
  assert.equal(await decide(`${STAGING}/login`, 'POST'), 'abort')
  assert.equal(await decide('https://evil.example/x', 'GET'), 'abort')
  assert.equal(await decide(`${STAGING}/learn/17530`, 'GET'), 'abort')
})

const failureCases = [
  ['wrong first-frame paint', { paintMode: 'wrong-first' }, 'paint-first-frame-wrong'],
  ['wrong intermediate frame', { paintMode: 'wrong-intermediate' }, 'paint-frame-wrong'],
  ['missing first frame', { paintMode: 'missing-first' }, 'paint-missing-first-frame'],
  ['frame never arrives', { paintMode: 'frame-never' }, 'paint-missing-first-frame'],
  ['paint capture exhausted (correct frames)', { paintMode: 'exhausted' }, 'paint-capture-truncated'],
  ['masking unresolved', { invalidMaskRegion: true }, 'screenshot-masking'],
  ['persisted store mismatch', { snapshotStored: 'dark' }, 'snapshot-mismatch'],
  ['bad aria name', { ariaLabelOverride: { light: 'wrong name' } }, 'snapshot-mismatch'],
  ['target too small', { radioWidth: 40, radioHeight: 40 }, 'snapshot-mismatch'],
  ['invisible focus outline', { outlineStyle: 'none', outlineWidth: 0 }, 'focus-outline'],
  ['focus not visible', { focusVisible: false, outlineStyle: 'none' }, 'focus-visible'],
  ['Enter does not select', { enterWorks: false }, 'activation-enter'],
  ['Space does not select', { spaceWorks: false }, 'activation-space'],
  ['missing control', { missingControl: true }, 'control-timeout'],
]

for (const [label, mutation, reason] of failureCases) {
  test(`lifecycle failure: ${label} fails closed with ${reason} and cleanup`, async () => {
    const { ok, records, browser } = await runHarness(() => ({ ...mutation }))
    assert.equal(ok, false)
    assert.ok(records.some((r) => !r.ok && r.detail.includes(`reason=${reason}`)),
      `${label}: expected reason=${reason}, got ${JSON.stringify(records.filter((r) => !r.ok).map((r) => r.detail))}`)
    for (const ctx of browser.contexts) assert.ok(ctx.closeCalls >= 1, 'context closed after failure')
  })
}

test('prod and bad origins are refused before any context in isolated mode', async () => {
  const prod = await runHarness(goodFactory, { target: 'prod' })
  assert.equal(prod.ok, false)
  assert.equal(prod.browser.created, 0)
  assert.ok(prod.records[0].detail.includes('target-not-staging'))

  const badOrigin = await runHarness(goodFactory, { baseUrl: 'https://gameofcreation.tech' })
  assert.equal(badOrigin.ok, false)
  assert.equal(badOrigin.browser.created, 0)
  assert.ok(badOrigin.records[0].detail.includes('origin-denied'))

  const normalProd = await runHarness(goodFactory, { target: 'prod', isolated: false })
  assert.equal(normalProd.ok, true)
  assert.equal(normalProd.browser.created, 0)
  assert.ok(normalProd.records[0].detail.includes('staging only'))
})

test('snapshot evaluator rejects wrong native scheme and implicit persistence', () => {
  const radios = (mode) => helper.MODES.map((m) => ({
    mode: m, checked: m === mode, ariaLabel: helper.expectedName(m, mode),
    title: helper.LABELS[m], text: '', width: 52, height: 52, visible: true, disabled: false,
  }))
  const base = { attr: 'light', stored: null, cookie: null, groups: [{ radios: radios('system') }], native: { inline: 'light', computed: 'light' } }
  const okImplicit = q2t.Q2T_evaluateSnapshot(base, { mode: 'system', systemEffective: 'light', explicit: false })
  assert.equal(okImplicit.ok, true, JSON.stringify(okImplicit.problems))
  const persisted = q2t.Q2T_evaluateSnapshot({ ...base, stored: 'light' }, { mode: 'system', systemEffective: 'light', explicit: false })
  assert.equal(persisted.ok, false)
  const badNative = q2t.Q2T_evaluateSnapshot({ ...base, native: { inline: 'dark', computed: 'dark' } }, { mode: 'system', systemEffective: 'light', explicit: false })
  assert.equal(badNative.ok, false)
  assert.equal(badNative.reasonCode, 'native-scheme-mismatch')
})

test('focus evaluator rejects lost focus and low ring contrast', () => {
  const good = {
    insideGroup: true, activeMode: 'system', checkedMode: 'system',
    tabStops: [{ mode: 'system', tabIndex: 0 }, { mode: 'light', tabIndex: -1 }, { mode: 'dark', tabIndex: -1 }],
    focusVisible: true, outlineStyle: 'solid', outlineWidth: 3,
    outlineColor: 'rgb(75, 68, 184)', surfaceColor: 'rgb(243, 240, 247)',
  }
  assert.equal(q2t.Q2T_evaluateFocus(good).ok, true)
  assert.ok(q2t.Q2T_evaluateFocus({ ...good, insideGroup: false, activeMode: null }).problems.includes('focus-lost'))
  const low = q2t.Q2T_evaluateFocus({ ...good, outlineColor: 'rgb(243, 240, 247)' })
  assert.ok(low.problems.includes('focus-contrast'), JSON.stringify(low))
  // Transparent / faint-alpha outlines must not pass as opaque black.
  const transparent = q2t.Q2T_evaluateFocus({
    ...good, outlineColor: 'rgba(0, 0, 0, 0)', surfaceColor: 'rgb(255, 255, 255)',
  })
  assert.equal(transparent.contrast, 1)
  assert.ok(transparent.problems.includes('focus-contrast'), JSON.stringify(transparent))
  const faint = q2t.Q2T_evaluateFocus({
    ...good, outlineColor: 'rgba(0, 0, 0, 0.1)', surfaceColor: 'rgb(255, 255, 255)',
  })
  assert.ok(faint.problems.includes('focus-contrast'), JSON.stringify(faint))
  // Half-alpha black over white composites to a genuinely visible ring.
  const half = q2t.Q2T_evaluateFocus({
    ...good, outlineColor: 'rgba(0, 0, 0, 0.5)', surfaceColor: 'rgb(255, 255, 255)',
  })
  assert.equal(half.ok, true, JSON.stringify(half))
})
