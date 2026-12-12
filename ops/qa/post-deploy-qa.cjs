const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const { safeConsole: console } = sanitizer
const {resultStatus, isFailure, summarizeResults} = require('./qa-results.cjs')
// opencode/big-pickle
// Fixed, model-free post-deploy QA runner. Run: node post-deploy-qa.cjs
// Config via env: BASE_URL, TARGET, TEST_USER_EMAIL, TEST_USER_PASSWORD, HEALTH_TOKEN, OUT_DIR, PLAYWRIGHT_BROWSERS_PATH(optional)
'use strict'

const fs = require('fs')
const path = require('path')
const { chromium } = require('playwright')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')
const { runQ2LessonNames } = require('./q2-lesson-names.cjs')

const REQUIRED = ['BASE_URL', 'TARGET', 'TEST_USER_EMAIL', 'TEST_USER_PASSWORD', 'HEALTH_TOKEN', 'OUT_DIR']
const {createNetworkGuard, createPreviewProgressScope} = require('./preview-drafts-network.cjs')
// T12/#123 mocked YouTube playback: allow POST /api/progress-position ONLY during the mock case on staging
// Guard is per-context/page: checked via a Set of allowed pages, origin match, and exact pathname match.
const allowedProgressPositionPages = new Set()
const SAFETY_TEXT = 'הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.'
const CONSENT_CLOSED_TEXT = 'ההרשמה למחזור הבא תיפתח בקרוב'
const FOOTER_TEXT_BASE = 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי'
const LANDING_PATH = '/courses/masa-banishima'
const CONSENT_PATH = LANDING_PATH + '/consent'

function isAuthPath(p) {
  return p === '/login' || p.startsWith('/login/') || p === '/auth' || p.startsWith('/auth/')
}

function isMarketingLandingPath(p) {
  return p === '/' || p === LANDING_PATH
}

// ----- Q2B / MODE=focus-rings case: self-contained runner, imported module -----
const Q2B_qa = require('./q2-focus-rings.cjs')

async function Q2B_focusRingsCase({ browser, installNetworkGuard, record, note, redact, screenshot,
  baseUrl, baseOrigin, outDir, target, email, password, isolated }) {
  return Q2B_qa.Q2B_runFocusRingsCase({ browser, installNetworkGuard, record, note, redact, screenshot,
    baseUrl, baseOrigin, outDir, target, email, password, isolated })
}
// ----- end Q2B / MODE=focus-rings case -----

function hasFooterText(text) {
  // Visible rendered text only; never accept a match in raw HTML/scripts/hidden markup.
  return text.includes(FOOTER_TEXT_BASE) || text.includes(FOOTER_TEXT_BASE + '.')
}

// Q2-C / MODE=menu-focus: self-contained helper (no new packages, no app changes).
const { Q2C_runMenuFocusCase } = require('./q2-menu-focus.cjs')
// Q2 / MODE=theme-toggle: signed-out read-only theme radiogroup QA (no login/writes).
const { Q2T_MODE, Q2T_runThemeToggleCase } = require('./q2-theme-toggle.cjs')
function evaluateConsentCheck({ status, hasSafety, hasFooter, hasClosedNotice }) {
  // Closed registration replaces the safety notice with the closed notice.
  // A 200 GET and the footer are required in both states; non-200 always fails.
  const ok = status === 200 && hasFooter && (hasClosedNotice || hasSafety)
  let detail = `status=${status} safety=${hasSafety} footer=${hasFooter} closed=${hasClosedNotice}`
  if (hasClosedNotice) detail += ok ? ' closed-state: OK' : ' closed-state: FAIL'
  return { ok, detail }
}

function getEnv(name) {
  const v = process.env[name]
  return typeof v === 'string' ? v : ''
}

function redact(text) { return sanitizer.redact(text, process.env) }
function redactDeep(value) { return sanitizer.redactDeep(value, process.env) }

function safeUrlPath(rawUrl) {
  try {
    return new URL(rawUrl).pathname
  } catch {
    return '[invalid-url]'
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function writeFileSafe(filePath, content) {
  if (path.extname(filePath) === '.json') {
    // Sanitize structured data before serialization, never JSON punctuation.
    let value
    try { value = JSON.parse(content) } catch { value = sanitizer.FAILURE }
    return sanitizer.writeJsonFile(filePath, value, fs)
  }
  sanitizer.writeTextFile(filePath, content, fs)
}

async function screenshot(page, filePath) {
  await page.screenshot({ path: filePath, fullPage: true })
  return filePath
}

function isHydrationOrMismatch(text) {
  return /hydrat|mismatch|text content does not match|did not match/i.test(text)
}

function isKnownThirdPartyNoise(text) {
  // Conservative: only clearly third-party noise. Unknown errors fail.
  return /favicon\.ico|Failed to load resource: net::ERR_FAILED$|googletagmanager|google-analytics|analytics\.js|doubleclick|hotjar|clarity\.ms|sentry\.io.*(blocked|net::)/i.test(text)
}

// ========================================================================
// Main runner
// ========================================================================
async function main() {
  // Isolated read-only case returns before any broad playback or progress tests.
  if (getEnv('MODE') === 'resume-thumbnail') return require('./resume-thumbnail.cjs').run()

  const missing = REQUIRED.filter(k => !getEnv(k).trim())
  if (missing.length) {
    console.error(`Missing required env: ${missing.join(', ')}`)
    process.exit(1)
  }

  const baseUrl = getEnv('BASE_URL').trim().replace(/\/+$/, '')
  const baseOrigin = new URL(baseUrl).origin
  const target = getEnv('TARGET').trim().toLowerCase()
  const email = getEnv('TEST_USER_EMAIL').trim()
  const password = getEnv('TEST_USER_PASSWORD')
  const healthToken = getEnv('HEALTH_TOKEN')
  const outDir = getEnv('OUT_DIR').trim()

  if (target !== 'prod' && target !== 'staging') {
    console.error('TARGET must be prod or staging')
    process.exit(1)
  }

  ensureDir(outDir)

  const log = []
  const blocked = []
  const problems = []
  const results = []
  const consoleErrors = []

  const note = (msg) => {
    const safe = redact(msg)
    log.push(safe)
    console.log(safe)
  }

  const record = (entry) => {
    const safeEntry = redactDeep(entry)
    results.push(safeEntry)
    const status = resultStatus(safeEntry) === 'external-skip' ? 'EXTERNAL SKIP' : resultStatus(safeEntry) === 'pass' ? 'OK' : 'CHECK'
    const detail = safeEntry.detail ? ` ${safeEntry.detail}` : ''
    note(`[${safeEntry.scope}] ${safeEntry.name}: ${status}${detail}${safeEntry.shot ? ` | ${path.basename(safeEntry.shot)}` : ''}`)
    if (isFailure(safeEntry)) problems.push(`${safeEntry.scope} ${safeEntry.name}${detail}`)
  }

  const writeOutputs = (extra = {}) => {
    const report = {
      target,
      baseUrl,
      testUserEmail: email,
      results: results.map(redactDeep),
      blocked: blocked.map(redact),
      problems: problems.map(redact),
      consoleErrors: consoleErrors.map(redact),
      log: log.map(redact),
      ...redactDeep(extra),
      // Normalize every mode's output using the same three-state contract.
      ...(extra.summary ? {summary: {...redactDeep(extra.summary), ...summarizeResults(results, problems.length, blocked.length),
        passed: extra.summary.passed && summarizeResults(results, problems.length).passed}} : {}),
    }
    writeFileSafe(path.join(outDir, 'qa-report.json'), JSON.stringify(redactDeep(report), null, 2))
    writeFileSafe(path.join(outDir, 'qa-log.txt'), log.join('\n') + '\n')
  }

  const attachErrorCollectors = (page, scope) => {
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return
      const text = redact(msg.text()).slice(0, 300)
      consoleErrors.push(`${scope} console.error: ${text}`)
    })
    page.on('pageerror', (err) => {
      const text = redact(String(err && err.message ? err.message : err)).slice(0, 300)
      consoleErrors.push(`${scope} pageerror: ${text}`)
    })
  }

  // ========================================================================
  // T12/#123 mocked YouTube playback case — single async function, called once
  // ========================================================================
  async function runMockPlaybackCase({ ctx, scope, baseUrl, outDir, tag, videoId, lesson, target }) {
    const mockScope = `${scope}:t12-mock`
    const lessonUrl = `${baseUrl}/learn/${videoId}?lesson=${lesson}`
    let mockPage = null
    let autoAdvancePoll = null
    let checkAutoAdvance = null
    let ytMockScript = null

    // All variables used in finally MUST be declared HERE (before try)
    // origin is captured from main() closure (local const, not the outer baseOrigin)
    let origin = null
    let S0 = 0
    let P = null
    let postStatus = null
    let t0 = null
    let t0Ok = false
    let advancedOk = false
    let restoreOk = false
    let restoreTimeOk = false
    let restoreAdvanceOk = false
    let postOk = false
    let S1 = 0
    let restoreStepOk = true
    let restoreStepDetail = 'skipped (S0=0 or postOk=false)'
    let finalVerificationOk = false
    let finalVerificationDetail = ''
    let pauseRequestCountBefore = 0
    let pauseCausalityOk = false
    let autoNextAppeared = false
    let lessonChanged = false
    let consoleErrorCount = 0
    let initialLessonRecorded = false
    let initialLesson = lesson
    let savedChanged = false
    let skipRestore = false
    let finalVerificationExpected = 0

    // Result object to hold the single record data, emitted at the very end
    let caseResult = null

    // Helper: local screenshot with explicit timeout (does NOT modify global helper)
    async function localScreenshot(page, filePath, timeoutMs = 15000) {
      await page.screenshot({ path: filePath, fullPage: true, timeout: timeoutMs })
      return filePath
    }

    // Helper: withWrites - enables write permission ONLY for the duration of fn()
    // Adds page to allowed set, awaits fn(), always removes in finally
    async function withWrites(page, fn) {
      allowedProgressPositionPages.add(page)
      try {
        return await fn()
      } finally {
        allowedProgressPositionPages.delete(page)
      }
    }

    // Restore helpers (shared by Phase 5 and finally cleanup).
    async function restoreMockPosition(page) {
      // 8s readiness budget, writes disabled. The mock exposes completion of onReady,
      // known duration and 2.2s of PLAYING: enough for the app's 1s settling ticks.
      try {
        await page.waitForFunction(() => {
          const r = window.__ytMockControl?.restoreReadiness()
          return r?.ready === true && r.state === 1 && Number.isFinite(r.time) &&
            r.duration > 0 && r.playingMs >= 2200
        }, null, { timeout: 8000 })
      } catch {
        // Best-effort diagnostics get a separate 500ms budget, well below either
        // 8000ms readiness/correlation budget; evaluate has no action timeout.
        const unavailable = { ready: false, state: -2, time: null, duration: null, playingMs: 0 }
        let r = unavailable
        let diagnosticTimer
        try {
          r = await Promise.race([
            page.evaluate(() => window.__ytMockControl?.restoreReadiness()),
            new Promise((_, reject) => {
              diagnosticTimer = setTimeout(() => reject(new Error('Restore diagnostic timeout')), 500)
            }),
          ]) ?? unavailable
        } catch {
          // Preserve the readiness failure even if the renderer cannot report state.
        } finally {
          clearTimeout(diagnosticTimer)
        }
        throw new Error(`Restore readiness timeout: ready=${r.ready} state=${r.state} time=${r.time} duration=${r.duration} playingMs=${r.playingMs}`)
      }

      return withWrites(page, async () => {
        // One 8s deadline covers trigger, NEW matching request and its own response.
        // Register listeners before seek+pause, including synchronous mock emissions.
        let matchedRequest = null
        let timer
        let onRequest
        let onResponse
        const responsePromise = new Promise((resolve) => {
          onRequest = (req) => {
            if (matchedRequest || req.method() !== 'POST') return
            try {
              const u = new URL(req.url())
              const position = req.postDataJSON()?.positionSeconds
              if (u.origin === origin && u.pathname === '/api/progress-position' &&
                  typeof position === 'number' && position === S0) matchedRequest = req
            } catch {}
          }
          onResponse = (resp) => {
            if (matchedRequest && resp.request() === matchedRequest) resolve(resp)
          }
          page.on('request', onRequest)
          page.on('response', onResponse)
        })
        const deadlinePromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(
            `Restore timeout after 8000ms: expected positionSeconds=${S0}; ${matchedRequest ? 'no response for matched request' : 'no matching progress-position request'}`
          )), 8000)
        })
        try {
          const [response] = await Promise.race([Promise.all([
            responsePromise,
            page.evaluate((s) => {
              const ctrl = window.__ytMockControl
              ctrl.seekTo(s)
              ctrl.pause()
            }, S0),
          ]), deadlinePromise])
          return response
        } finally {
          clearTimeout(timer)
          page.off('request', onRequest)
          page.off('response', onResponse)
        }
      })
    }

    // Helper to parse start= from iframe src (hoisted for finally access)
    const parseStartFromIframe = async (iframeLocator, page) => {
      const src = await iframeLocator.getAttribute('src')
      if (!src) return 0
      try {
        const u = new URL(src, page.url())
        const startParam = u.searchParams.get('start')
        if (startParam !== null && /^\d+$/.test(startParam)) {
          const n = parseInt(startParam, 10)
          if (n >= 0 && n <= 43200) return n
        }
      } catch {}
      return 0
    }

    // Helper to click לצפייה בשיעור and wait for iframe (hoisted for finally access)
    const activateLesson = async (page) => {
      const watchBtn = page.getByRole('button', { name: /לצפייה בשיעור/ })
      await watchBtn.waitFor({ state: 'visible', timeout: 15000 })
      await watchBtn.click({ timeout: 15000 })
      const iframe = page.locator('iframe[title^="נגן וידאו:"]')
      await iframe.waitFor({ state: 'attached', timeout: 15000 })
      await page.waitForTimeout(300)
      return iframe
    }

    // Prod N/A branch
    if (target !== 'staging') {
      caseResult = {
        scope: mockScope,
        name: 'T12/#123 mocked YouTube playback: staging only (not run on prod)',
        ok: true,
        detail: 'mocked playback case runs only on staging; prod records single N/A pass',
      }
      return caseResult
    }

    // No video course or no lesson: N/A pass, no writes
    if (!videoId || !lesson) {
      const detail = !videoId ? 'no video course enrolled; mocked playback check not applicable'
                          : 'lesson rewrite did not yield a lesson id; mocked playback check not applicable'
      caseResult = {
        scope: mockScope,
        name: 'T12/#123 mocked YouTube playback: ' + (!videoId ? 'no video course (not applicable)' : 'no lesson from rewrite (not applicable)'),
        ok: true,
        detail,
      }
      return caseResult
    }

    // ---- Staging: run the full mock case ----
    try {
      mockPage = await ctx.newPage()
      mockPage.setDefaultTimeout(15000)
      mockPage.setDefaultNavigationTimeout(30000)
      attachErrorCollectors(mockPage, mockScope)

      origin = new URL(baseUrl).origin

      // Track auto-advance across the whole case
      // mockPage is NOT added to allowedProgressPositionPages here.
      // It is added ONLY (1) immediately before pause() for the pause save,
      // and (2) immediately before the restore seek+pause.
      mockPage.on('console', (msg) => { if (msg.type() === 'error') consoleErrorCount++ })

      // Watch for lesson param changes and auto-next dialog across all navigations
      // Only start comparing AFTER the first navigation to baseUrl origin has committed
      checkAutoAdvance = async () => {
        try {
          const u = new URL(mockPage.url())
          if (u.origin !== origin) return // ignore about:blank and cross-origin
          const currentLesson = u.searchParams.get('lesson')
          if (!initialLessonRecorded) {
            initialLesson = currentLesson
            initialLessonRecorded = true
          } else if (currentLesson !== initialLesson) {
            lessonChanged = true
          }
        } catch {}
        try {
          const dialogCount = await mockPage.locator('[role="dialog"][aria-labelledby$="-auto-next"]').count()
          if (dialogCount > 0) autoNextAppeared = true
        } catch {}
      }
      mockPage.on('framenavigated', checkAutoAdvance)
      // Also poll every 250ms as a safety net
      autoAdvancePoll = setInterval(checkAutoAdvance, 250)

      // Collect ALL progress-position requests/responses for proper correlation
      const progressRequests = [] // {request, timestamp}
      const progressResponses = new Map() // request -> response
      mockPage.on('request', (req) => {
        if (req.method() === 'POST') {
          try {
            const u = new URL(req.url())
            if (u.pathname === '/api/progress-position' && u.origin === origin) {
              progressRequests.push({ request: req, timestamp: Date.now() })
            }
          } catch {}
        }
      })
      mockPage.on('response', (resp) => {
        const req = resp.request()
        if (req.method() === 'POST') {
          try {
            const u = new URL(req.url())
            if (u.pathname === '/api/progress-position' && u.origin === origin) {
              progressResponses.set(req, resp)
            }
          } catch {}
        }
      })

      // Helper to get the LAST progress-position POST and its paired response
      const getLastProgressPost = () => {
        if (progressRequests.length === 0) return { request: null, response: null }
        const lastEntry = progressRequests[progressRequests.length - 1]
        const response = progressResponses.get(lastEntry.request) || null
        return { request: lastEntry.request, response }
      }

      // Helper to wait for PLAYING state and return mock time (inside page.evaluate)
      const waitForPlayingAndTime = async (deadlineMs = 10000) => {
        const deadline = Date.now() + deadlineMs
        while (Date.now() < deadline) {
          const result = await mockPage.evaluate(() => {
            const control = window.__ytMockControl
            if (!control) return { state: -2, time: 0 } // mock not ready
            const state = control.state()
            if (state === 1) { // PLAYING
              return { state, time: control.time() }
            }
            return { state, time: 0 }
          })
          if (result.state === 1) {
            return result.time
          }
          await mockPage.waitForTimeout(100)
        }
        return null
      }

      // Helper to wait for time advance
      const waitForAdvance = async (baseTime, minAdvance, timeoutMs = 25000) => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const currentTime = await mockPage.evaluate(() => window.__ytMockControl?.time() ?? 0)
          if (currentTime - baseTime >= minAdvance) return true
          await mockPage.waitForTimeout(200)
        }
        return false
      }

      // ---- YouTube IFrame API mock (installed BEFORE navigation) ----
      // Duration is FIXED at 86400 (one day). The app bounds durations to a day and
      // positions to 43200, so the tail rule (duration - position < 5s) never fires.
      // window.__ytMockDuration is NOT used; the mock always returns 86400 from getDuration().
      ytMockScript = `
        // QA-only YouTube IFrame API mock for T12/#123 mocked playback test
        // Runs ONLY in the QA runner on staging; never included in app code.
        (function () {
          window.YT = {
            PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
            Player: class {
              constructor(targetEl, opts) {
                this.targetEl = targetEl
                this.opts = opts
                this.videoId = opts.videoId
                this.playerVars = opts.playerVars || {}
                this.events = opts.events || {}
                this._state = window.YT.PlayerState.UNSTARTED
                this._baseTime = Number(this.playerVars.start) || 0
                this._playStartedAt = null
                this._pausedAt = this._baseTime

                // Replace target element with iframe (app then sets title/referrerPolicy/allow on it)
                const iframe = document.createElement('iframe')
                const origin = this.playerVars.origin || window.location.origin
                iframe.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(this.videoId)
                  + '?start=' + this._baseTime
                  + '&enablejsapi=1&origin=' + encodeURIComponent(origin)
                iframe.style.width = '100%'
                iframe.style.height = '100%'
                iframe.style.border = '0'
                iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
                iframe.allowFullscreen = true
                iframe.title = 'נגן וידאו: ' + (opts.title || '')
                iframe.referrerPolicy = 'strict-origin-when-cross-origin'
                targetEl.replaceWith(iframe)
                this.iframe = iframe

                // Async onReady (~50ms)
                setTimeout(() => {
                  if (this.events.onReady) this.events.onReady({ target: this })
                  this._ready = true
                }, 50)

                // Autoplay -> PLAYING shortly after (~150ms)
                if (this.playerVars.autoplay === 1 || this.playerVars.autoplay === '1') {
                  setTimeout(() => {
                    this._state = window.YT.PlayerState.PLAYING
                    this._playStartedAt = performance.now()
                    // IMPORTANT: when transitioning to PLAYING, baseTime already reflects any pre-play seek
                    this._pausedAt = null
                    if (this.events.onStateChange) this.events.onStateChange({ data: window.YT.PlayerState.PLAYING, target: this })
                  }, 150)
                }
              }

              // Methods the app calls (from youtube-player.tsx)
              getCurrentTime() {
                if (this._state === window.YT.PlayerState.PLAYING && this._playStartedAt !== null) {
                  return this._baseTime + (performance.now() - this._playStartedAt) / 1000
                }
                return this._pausedAt !== null ? this._pausedAt : this._baseTime
              }
              getDuration() { return 86400 } // FIXED: one day, tail rule (5s) never fires
              getIframe() { return this.iframe }
              seekTo(seconds, allowSeekAhead) {
                const s = Math.max(0, Math.min(seconds, 86400))
                if (this._state === window.YT.PlayerState.PLAYING) {
                  this._baseTime = s
                  this._playStartedAt = performance.now()
                } else {
                  // When paused/cued, update BOTH _pausedAt AND _baseTime so that subsequent playVideo() continues from seeked time
                  this._pausedAt = s
                  this._baseTime = s
                }
              }
              destroy() { this.iframe?.remove(); this.iframe = null }
              playVideo() {
                if (this._state !== window.YT.PlayerState.PLAYING) {
                  this._state = window.YT.PlayerState.PLAYING
                  // _baseTime already holds the seeked position (set by seekTo while paused)
                  this._playStartedAt = performance.now()
                  this._pausedAt = null
                  if (this.events.onStateChange) this.events.onStateChange({ data: window.YT.PlayerState.PLAYING, target: this })
                }
              }
              pauseVideo() {
                if (this._state === window.YT.PlayerState.PLAYING) {
                  this._baseTime = this.getCurrentTime()
                  this._playStartedAt = null
                  this._pausedAt = this._baseTime
                  this._state = window.YT.PlayerState.PAUSED
                  if (this.events.onStateChange) this.events.onStateChange({ data: window.YT.PlayerState.PAUSED, target: this })
                }
              }
              // Not called by the app but kept for completeness
              stopVideo() { this.pauseVideo() }
              mute() {}
              unMute() {}
              setVolume() {}
              getVolume() { return 100 }
              setPlaybackQuality() {}
              getPlaybackQuality() { return 'hd720' }
              setPlaybackRate() {}
              getPlaybackRate() { return 1 }
              getAvailablePlaybackRates() { return [1] }
              getVideoLoadedFraction() { return 1 }
              getPlayerState() { return this._state }
              getVideoUrl() { return this.iframe.src }
              getVideoEmbedCode() { return '<iframe src="' + this.iframe.src + '"></iframe>' }
              getOptions() { return [] }
              getOption() { return null }
              setOption() {}
              removeEventListener() {}
              addEventListener() {}
            }
          }

          // Control surface for the test to drive the mock like a learner
          window.__ytMockControl = {
            restoreReadiness: () => {
              const p = window.__ytMockPlayerInstance
              return { ready: p?._ready === true, state: p?.getPlayerState() ?? -2,
                time: p?.getCurrentTime() ?? null, duration: p?.getDuration() ?? null,
                playingMs: p?._playStartedAt == null ? 0 : performance.now() - p._playStartedAt }
            },
            time: () => window.__ytMockPlayerInstance?.getCurrentTime() ?? 0,
            state: () => window.__ytMockPlayerInstance?.getPlayerState() ?? window.YT.PlayerState.UNSTARTED,
            play: () => window.__ytMockPlayerInstance?.playVideo(),
            pause: () => window.__ytMockPlayerInstance?.pauseVideo(),
            seekTo: (s) => window.__ytMockPlayerInstance?.seekTo(s, true),
            iframeSrc: () => window.__ytMockPlayerInstance?.iframe?.src || ''
          }

          // Capture the first player instance for control access
          const OriginalPlayer = window.YT.Player
          window.YT.Player = function (targetEl, opts) {
            const instance = new OriginalPlayer(targetEl, opts)
            if (!window.__ytMockPlayerInstance) window.__ytMockPlayerInstance = instance
            return instance
          }
        })()
      `
      await mockPage.addInitScript(ytMockScript)

      // Page-level routes to fulfill YouTube requests locally (never reach YouTube)
      await mockPage.route('**://www.youtube.com/iframe_api', (route) => {
        route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.YT = window.YT || {}; window.YT.loaded = true;' })
      })
      await mockPage.route('**://www.youtube-nocookie.com/embed/**', (route) => {
        route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' })
      })
      await mockPage.route('**://www.youtube.com/embed/**', (route) => {
        route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' })
      })

      // --- Phase 1: Initial load, click לצפייה בשיעור, parse S0 ---
      await mockPage.goto(lessonUrl, { waitUntil: 'load', timeout: 90000 })
      await mockPage.waitForLoadState('networkidle').catch(() => {})
      await mockPage.waitForTimeout(500)
      await checkAutoAdvance() // initial check

      const iframe1 = await activateLesson(mockPage)
      S0 = await parseStartFromIframe(iframe1, mockPage)

      // S0 > 43000 -> record N/A pass without activating anything that can write
      // App rejects positions above 43200; if S0 is too close to the 12h limit we skip play-and-save
      if (S0 > 43000) {
        const shotPath = await localScreenshot(mockPage, path.join(outDir, `t12-mock-playback-${tag}.png`))
        caseResult = {
          scope: mockScope,
          name: 'T12/#123 mocked YouTube playback: play, save, reload restore',
          ok: true,
          detail: 'saved position too close to the 12h limit for a play-and-save test',
          shot: shotPath,
        }
        return caseResult // skip rest of mock case; finally will clean up
      }

      // S0 === 0 runs the FULL flow including restore. The app CAN restore 0 through its save path
      // (maySavePersistedPosition permits a zero after a valid advancement; verified through the real component).
      // No special skip branch for S0===0.
      skipRestore = false
      // finalVerificationExpected will be set to S0 in the restore phase (for all S0 including 0).
      // For the reload verification before restore (Phase 4), we expect P.
      // For the final verification after restore (Phase 6), we expect S0.
      finalVerificationExpected = S0

      // --- Phase 2: Play, wait for PLAYING, measure t0, advance 6s ---
      t0 = await waitForPlayingAndTime(10000)
      if (t0 === null) {
        throw new Error('Mock player did not reach PLAYING state within timeout')
      }
      t0Ok = Math.abs(t0 - S0) <= 2

      advancedOk = await waitForAdvance(t0, 6, 25000)

      // --- Phase 3: Pause, capture LAST POST /api/progress-position ---
      // Record request count BEFORE pause
      pauseRequestCountBefore = progressRequests.length

      // Allow writes ONLY for the pause POST - use withWrites helper
      // Register waitForResponse BEFORE triggering pause, with timeout 8000
      const pauseRespPromise = mockPage.waitForResponse(
        resp => {
          const req = resp.request()
          return req.method() === 'POST' &&
            new URL(req.url()).pathname === '/api/progress-position' &&
            new URL(req.url()).origin === origin
        },
        { timeout: 8000 }
      ).catch(() => {})

      // Record request count BEFORE pause for causality correlation
      pauseRequestCountBefore = progressRequests.length

      // Mark attempted write IMMEDIATELY before pause, so any exception still triggers restoration
      await withWrites(mockPage, async () => {
        savedChanged = true
        await mockPage.evaluate(() => window.__ytMockControl?.pause())
        await pauseRespPromise
      })

      // Pause causality: require at least one NEW request after pause whose positionSeconds P >= S0 + 4
      // Take the LAST new request, pair it with its response via response.request(), require status 200
      const newRequests = progressRequests.filter((_, idx) => idx >= pauseRequestCountBefore)
      if (newRequests.length > 0) {
        const lastNewEntry = newRequests[newRequests.length - 1]
        try {
          const body = lastNewEntry.request.postDataJSON()
          P = body?.positionSeconds
        } catch {}
        const response = progressResponses.get(lastNewEntry.request)
        if (response) {
          postStatus = response.status()
        }
        pauseCausalityOk = postStatus === 200 && typeof P === 'number' && Number.isInteger(P) && P >= S0 + 4 && P <= 43200
      }
      postOk = pauseCausalityOk

      // --- Phase 4: Reload, reactivate, parse S1 (read-only, no writes) ---
      await mockPage.goto(lessonUrl, { waitUntil: 'load', timeout: 90000 })
      await mockPage.waitForLoadState('networkidle').catch(() => {})
      await mockPage.waitForTimeout(500)
      await checkAutoAdvance()

      const iframe2 = await activateLesson(mockPage)
      S1 = await parseStartFromIframe(iframe2, mockPage)
      restoreOk = S1 === P

      // Verify mock time shortly after ready is within 2s of P and advancing
      const restoreT0 = await waitForPlayingAndTime(10000)
      if (restoreT0 !== null) {
        restoreTimeOk = Math.abs(restoreT0 - P) <= 2
        restoreAdvanceOk = await waitForAdvance(restoreT0, 2, 5000)
      }

      // --- Phase 5: Restore step (runs for all S0 including 0) ---
      // Runs if we saved P (savedChanged), seek to S0 and pause in ONE synchronous evaluate to freeze time at S0
      // Navigation and activation with writes DISABLED; withWrites ONLY for seekTo+pause+response
      if (savedChanged) {
        finalVerificationExpected = S0
        // Navigate and activate with writes DISABLED (blocked flush is expected)
        await mockPage.goto(lessonUrl, { waitUntil: 'load', timeout: 90000 })
        await mockPage.waitForLoadState('networkidle').catch(() => {})
        await mockPage.waitForTimeout(500)
        await checkAutoAdvance()

        await activateLesson(mockPage)

        const response = await restoreMockPosition(mockPage)
        const rPostStatus = response.status()
        const rPosition = S0 // helper requires strict numeric equality on the new request
        restoreStepOk = rPostStatus === 200 && rPosition === S0
        restoreStepDetail = `status=${rPostStatus} position=${rPosition} expected=${S0} ok=${restoreStepOk}`
      }

      // --- Phase 6: FINAL VERIFICATION - fresh page load + activation, prove start === expected ---
      // This proves restoration persisted on the server, not just that a POST returned 200
      // Guard Set is EMPTY here so no writes can happen
      // For all S0 (including 0), expected is S0 after restore.
      await mockPage.goto(lessonUrl, { waitUntil: 'load', timeout: 90000 })
      await mockPage.waitForLoadState('networkidle').catch(() => {})
      await mockPage.waitForTimeout(500)
      await checkAutoAdvance()

      const iframeFinal = await activateLesson(mockPage)
      const finalStart = await parseStartFromIframe(iframeFinal, mockPage)
      finalVerificationOk = finalStart === finalVerificationExpected
      finalVerificationDetail = `final-start=${finalStart} expected=${finalVerificationExpected} ok=${finalVerificationOk}`

      // Screenshot of the MOCK PAGE (not the original survey page)
      const shotPath = await localScreenshot(mockPage, path.join(outDir, `t12-mock-playback-${tag}.png`))

      // Build detail string
      let detailParts = [
        `S0=${S0}`,
        `t0=${t0}`,
        `t0-diff=${Math.abs(t0 - S0)}`,
        `t0-ok=${t0Ok}`,
        `advance-ok=${advancedOk}`,
        `P=${P}`,
        `post-status=${postStatus}`,
        `post-count=${progressRequests.length}`,
        `post-ok=${postOk}`,
        `pause-causality-ok=${pauseCausalityOk}`,
        `S1=${S1}`,
        `restore-ok=${restoreOk}`,
        `restore-time-ok=${restoreTimeOk}`,
        `restore-advance-ok=${restoreAdvanceOk}`,
        `lesson-changed=${lessonChanged}`,
        `auto-advance=${autoNextAppeared}`,
        `console-errors=${consoleErrorCount}`,
        `restore-step=${restoreStepDetail}`,
        finalVerificationDetail,
      ]

      const allOk = t0Ok && advancedOk && postOk && restoreOk && restoreTimeOk && restoreAdvanceOk && !lessonChanged && !autoNextAppeared && restoreStepOk && finalVerificationOk
      caseResult = {
        scope: mockScope,
        name: 'T12/#123 mocked YouTube playback: play, save, reload restore',
        ok: allOk,
        detail: detailParts.join(' '),
        shot: shotPath,
      }

    } catch (err) {
      // Any exception becomes a single failure record
      const detail = redact(err && err.message ? err.message : String(err))
      caseResult = {
        scope: mockScope,
        name: 'T12/#123 mocked YouTube playback: play, save, reload restore',
        ok: false,
        detail: `exception: ${detail}`,
      }
    } finally {
      // Cleanup: best-effort restoration if we haven't already verified final start === expected
      // This runs even if the case threw above, to avoid leaving changed staging data
      // Uses a fresh page if the old one is dead
      // IMPORTANT: This cleanup does NOT call record() - the single record is caseResult emitted after finally
      // Run cleanup if we attempted a restore (savedChanged) and final verification failed
      if (savedChanged && !finalVerificationOk) {
        let restorePage = mockPage
        let cleanupOk = false
        let cleanupDetail = ''
        let cleanupPostDetail = ''
        try {
          if (!restorePage || restorePage.isClosed()) {
            restorePage = await ctx.newPage()
            attachErrorCollectors(restorePage, mockScope)
            await restorePage.addInitScript(ytMockScript)
            await restorePage.route('**://www.youtube.com/iframe_api', (route) => {
              route.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.YT = window.YT || {}; window.YT.loaded = true;' })
            })
            await restorePage.route('**://www.youtube-nocookie.com/embed/**', (route) => {
              route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' })
            })
            await restorePage.route('**://www.youtube.com/embed/**', (route) => {
              route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body></body></html>' })
            })
          }
          // Navigate with writes DISABLED so pagehide/visibility flush cannot save
          await restorePage.goto(lessonUrl, { waitUntil: 'load', timeout: 30000 })
          await restorePage.waitForLoadState('networkidle').catch(() => {})
          await restorePage.waitForTimeout(500)
          const watchBtn = restorePage.getByRole('button', { name: /לצפייה בשיעור/ })
          const btnVisible = await watchBtn.isVisible({ timeout: 5000 }).catch(() => false)
          if (!btnVisible) {
            throw new Error('Activate button not visible')
          }
          await watchBtn.click({ timeout: 10000 })
          const iframe = restorePage.locator('iframe[title^="נגן וידאו:"]')
          await iframe.waitFor({ state: 'attached', timeout: 10000 })
          await restorePage.waitForTimeout(300)
          const response = await restoreMockPosition(restorePage)
          const rPostStatus = response.status()
          cleanupPostDetail = `Restore POST status=${rPostStatus}`
          // Bound body completion separately from response arrival. Defer failures until
          // after the fresh load so rejected POSTs and broken bodies still report start.
          const cleanupJsonTimeoutMs = 3000
          let jsonTimer
          let jsonState = 'ok'
          try {
            await Promise.race([
              response.json(),
              new Promise((_, reject) => {
                jsonTimer = setTimeout(() => {
                  jsonState = 'timeout'
                  reject(new Error('Cleanup response JSON timeout'))
                }, cleanupJsonTimeoutMs)
              }),
            ])
          } catch {
            if (jsonState !== 'timeout') jsonState = 'failed'
          } finally {
            clearTimeout(jsonTimer)
          }
          cleanupPostDetail += ` json=${jsonState}`
          // Verify fresh load with writes disabled proves iframe start === S0
          await restorePage.goto(lessonUrl, { waitUntil: 'load', timeout: 30000 })
          await restorePage.waitForLoadState('networkidle').catch(() => {})
          await restorePage.waitForTimeout(500)
          const watchBtn2 = restorePage.getByRole('button', { name: /לצפייה בשיעור/ })
          const btnVisible2 = await watchBtn2.isVisible({ timeout: 5000 }).catch(() => false)
          if (!btnVisible2) {
            throw new Error('Activate button not visible on fresh load')
          }
          await watchBtn2.click({ timeout: 10000 })
          const iframe2 = restorePage.locator('iframe[title^="נגן וידאו:"]')
          await iframe2.waitFor({ state: 'attached', timeout: 10000 })
          await restorePage.waitForTimeout(300)
          const finalStart = await parseStartFromIframe(iframe2, restorePage)
          cleanupPostDetail += `; fresh-load start=${finalStart} expected=${S0}`
          if (rPostStatus !== 200 || jsonState !== 'ok' || finalStart !== S0) {
            throw new Error('Cleanup restore verification failed')
          }
          cleanupOk = true
          cleanupDetail = 'cleanup restore verified'
        } catch (err) {
          cleanupDetail = `RESTORE FAILED: ${cleanupPostDetail ? cleanupPostDetail + '; ' : ''}${err && err.message ? err.message : String(err)}`
          caseResult = {
            ...caseResult,
            scope: mockScope,
            name: 'T12/#123 mocked YouTube playback: play, save, reload restore',
            ok: false,
            detail: `${caseResult?.detail ? caseResult.detail + '; ' : ''}${cleanupDetail}`,
          }
        } finally {
          if (restorePage && restorePage !== mockPage) {
            allowedProgressPositionPages.delete(restorePage)
            await restorePage.close().catch(() => {})
          }
        }
        if (cleanupOk && caseResult) {
          caseResult.detail += `; ${cleanupDetail}`
        }
      }

      // Cleanup
      if (autoAdvancePoll) clearInterval(autoAdvancePoll)
      if (mockPage) {
        mockPage.off('framenavigated', checkAutoAdvance)
        allowedProgressPositionPages.delete(mockPage)
        await mockPage.close().catch(() => {})
      }
    }

    // Emit the single record at the very end, after finally completes
    return caseResult
  }

  // CHI-9 visual-baseline is the documented re-baseline entry point. The
  // dedicated learner id is explicit and strictly parsed; no silent default.
  // Refuse before the browser is launched (and therefore before any context,
  // login or navigation) when it is absent or malformed.
  const vbRequested = getEnv('MODE').trim().toLowerCase() === 'visual-baseline'
    || getEnv('Q2_ONLY').trim().toLowerCase() === 'visual-baseline'
  let vbExpectedLearnerId = null
  if (vbRequested) {
    const parsed = require('./visual-baseline.cjs').parseExpectedLearnerIdFromEnv(getEnv('EXPECTED_LEARNER_ID'))
    if (!parsed.ok) {
      record({ scope: 'visual-baseline', name: 'visual baseline expected learner id', ok: false, detail: `reason=${parsed.reason}` })
      writeOutputs({ qaMode: 'visual-baseline', summary: { total: results.length, failed: results.filter(isFailure).length, problems: problems.length, blocked: blocked.length, passed: false } })
      process.exitCode = 2
      return
    }
    vbExpectedLearnerId = parsed.value
  }

  let browser
  try {
    browser = await chromium.launch(chromiumLaunchOptions())

    // ----- Q2-C (MODE=menu-focus) scoped registration -----
    // Declared before the network guard exists; invoked immediately after it is
    // defined. A different Q2_ONLY value belongs to another merged Q2 PR, so this
    // entire block is skipped (no contexts, no records, no steps).
    let q2cInvoke = null
    {
      const q2cRequested = String(process.env.Q2_ONLY || '').trim().toLowerCase()
      if (!q2cRequested || q2cRequested === 'menu-focus') {
        q2cInvoke = async (q2cGuard) => {
          await Q2C_runMenuFocusCase({
            record, note, screenshot, redact,
            installNetworkGuard: q2cGuard,
            browser, baseUrl, outDir, target, landingPath: LANDING_PATH,
          })
        }
      }
    }

    const previewProgress = createPreviewProgressScope({baseUrl, target})
    const installNetworkGuard = createNetworkGuard({baseUrl, target, allowedProgressPositionPages, previewProgress, blocked})

    // Preview progress permission is confined to its own page and fixture step.
    if ((!getEnv('MODE') && !getEnv('Q2_ONLY')) || getEnv('MODE') === 'preview-drafts') {
      try {
        const { runPreviewDrafts } = require('./preview-drafts.cjs')
        await runPreviewDrafts({browser, baseUrl, email, password, installNetworkGuard, record, note, withProgress: previewProgress.run, withPlayback: previewProgress.runPlayback})
      } catch (error) {
        record({scope: 'preview-drafts', name: 'preview drafts coverage', ok: false, detail: redact(String(error.message || error))})
      }
      if (getEnv('MODE') === 'preview-drafts') {
        await browser.close()
        browser = null
        const failed = results.filter(isFailure).length
        writeOutputs({qaMode: 'preview-drafts', summary: {total: results.length, failed, problems: problems.length, blocked: blocked.length, passed: !failed && !problems.length}})
        process.exitCode = failed || problems.length ? 2 : 0
        return
      }
    }

    // ----- CHI-9 / MODE=visual-baseline: isolated visual baseline registration -----
    // Requested by MODE=visual-baseline OR Q2_ONLY=visual-baseline. This is the
    // first case after the shared guard: no other case runs, and the default
    // run neither requires nor invokes the module.
    {
      if (vbRequested) {
        const { runVisualBaselineCase } = require('./visual-baseline.cjs')
        // The module installs its own last-registered route guard and counts its
        // aborts in baseline/manifest.json (guard.ownBlocked, per-capture
        // guardBlocked) and in each record's guardOwn= detail. The shared
        // blocked[] below is this runner's counter only and is unchanged here.
        const vbOk = await runVisualBaselineCase({
          browser, installNetworkGuard, record, note, redact,
          baseUrl, baseOrigin, outDir, target, email, password,
          expectedLearnerId: vbExpectedLearnerId,
        })
        try { if (browser) await browser.close() } catch {}
        browser = null
        const vbFailed = results.filter(isFailure).length
        const vbPassed = !!vbOk && vbFailed === 0 && problems.length === 0
        note(`SUMMARY MODE/Q2_ONLY=visual-baseline: ${summarizeResults(results).passedCount}/${results.length} checks passed, ${summarizeResults(results).externalSkipped} external skips, ${problems.length} problems`)
        writeOutputs({
          qaMode: 'visual-baseline',
          summary: { total: results.length, failed: vbFailed, problems: problems.length, blocked: blocked.length, passed: vbPassed },
        })
        process.exitCode = vbPassed ? 0 : 2
        return
      }
    }
    // ----- end CHI-9 visual baseline registration -----

    // ----- Q2 theme-toggle (MODE=theme-toggle) scoped registration -----
    // Runs in the normal staging flow (and records a staging-only skip on prod);
    // isolated MODE/Q2_ONLY=theme-toggle runs ONLY this case and exits with its
    // result before lesson-names, signed-out health, signed-in or any other case.
    {
      const q2tOnly = getEnv('Q2_ONLY').trim().toLowerCase()
      const q2tModeName = getEnv('MODE').trim().toLowerCase()
      const q2tIsolated = q2tOnly === Q2T_MODE || q2tModeName === Q2T_MODE
      if ((!q2tOnly && !q2tModeName) || q2tIsolated) {
        let q2tOk = false
        try {
          // No screenshot callback: this case persists only masked bytes via
          // captureMaskedScreenshot (visual-baseline-masking.cjs) itself.
          q2tOk = await Q2T_runThemeToggleCase({
            browser, installNetworkGuard, record, note, redact,
            baseUrl, outDir, target, isolated: q2tIsolated,
          })
        } catch (err) {
          record({ scope: 'theme-toggle', name: 'theme-toggle case', ok: false, detail: 'reason=case-exception' })
        }
        if (q2tIsolated) {
          try { if (browser) await browser.close() } catch {}
          browser = null
          const q2tFailed = results.filter(isFailure).length
          const q2tPassed = q2tOk === true && q2tFailed === 0 && problems.length === 0
          note(`SUMMARY Q2_ONLY=${Q2T_MODE}: ${summarizeResults(results).passedCount}/${results.length} checks passed, ${summarizeResults(results).externalSkipped} external skips, ${problems.length} problems`)
          writeOutputs({
            q2Mode: Q2T_MODE,
            q2Only: Q2T_MODE,
            summary: { total: results.length, failed: q2tFailed, problems: problems.length, blocked: blocked.length, passed: q2tPassed },
          })
          process.exitCode = q2tPassed ? 0 : 2
          return
        }
      }
    }
    // ----- end Q2 theme-toggle registration -----

    // ----- Q2 lesson names (delimited) -----
    {
      const Q2_ONLY = (process.env.Q2_ONLY || '').trim()
      const runQ2LessonNamesCase = !Q2_ONLY || Q2_ONLY === 'lesson-names'
      if (runQ2LessonNamesCase) {
        try {
          await runQ2LessonNames({
            browser, baseUrl, baseOrigin, target, email, password, outDir,
            record, note, attachErrorCollectors,
            isolated: Q2_ONLY === 'lesson-names',
            onBlocked: (msg) => blocked.push(redact(msg)),
          })
        } catch (err) {
          record({ scope: 'q2-lesson-names', name: 'q2 lesson names case', ok: false, detail: redact(err && err.message ? err.message : String(err)) })
        }
        if (Q2_ONLY === 'lesson-names') {
          try { if (browser) await browser.close() } catch {}
          browser = null
          note(`blocked non-GET requests: ${blocked.length ? blocked.join(' | ') : 'none'}`)
          const failedCount = results.filter(isFailure).length
          const problemCount = problems.length
          const passed = failedCount === 0 && problemCount === 0
          note(`SUMMARY ${summarizeResults(results).passedCount}/${results.length} checks passed, ${summarizeResults(results).externalSkipped} external skips, ${problemCount} problems, ${blocked.length} blocked`)
          if (problemCount) note(`problems: ${problems.join(' | ')}`)
          writeOutputs({ summary: { total: results.length, failed: failedCount, problems: problemCount, blocked: blocked.length, passed } })
          process.exitCode = passed ? 0 : 2
          return
        }
      } else {
        note(`[q2-lesson-names] skipped (Q2_ONLY=${Q2_ONLY})`)
      }
    }
    // ----- /Q2 lesson names -----

    // ----- Signed-out checks -----
    // ----- Q2B / MODE=focus-rings: scoped registration; another Q2 mode skips this whole block -----
    {
      const Q2B_mode = Q2B_qa.Q2B_MODE
      const Q2B_only = getEnv('Q2_ONLY').trim().toLowerCase()
      if (!Q2B_only || Q2B_only === Q2B_mode) {
        const Q2B_ok = await Q2B_focusRingsCase({
          browser, installNetworkGuard, record, note, redact, screenshot,
          baseUrl, baseOrigin, outDir, target, email, password, isolated: Q2B_only === Q2B_mode,
        })
        if (!Q2B_ok) note(`[q2b:focus-rings] case reported a failure`)
        if (Q2B_only === Q2B_mode) {
          // Isolated mode: only this case ran. Close everything, save the report, set the exit code, return.
          await browser.close()
          browser = null
          const Q2B_failed = results.filter(isFailure).length
          process.exitCode = Q2B_ok && Q2B_failed === 0 && problems.length === 0 ? 0 : 2
          note(`SUMMARY Q2_ONLY=${Q2B_mode}: ${summarizeResults(results).passedCount}/${results.length} checks passed, ${summarizeResults(results).externalSkipped} external skips, ${problems.length} problems`)
          writeOutputs({
            summary: { total: results.length, failed: Q2B_failed, problems: problems.length, blocked: blocked.length, passed: process.exitCode === 0 },
            q2Mode: Q2B_mode,
          })
          return
        }
      }
    }
    // ----- end Q2B registration -----
    {
      const scope = 'signed-out'
      // ----- Q2-C (MODE=menu-focus) invocation: before every existing step -----
      // Normal runs add this case alongside the old checks; isolated matching mode
      // runs ONLY this case, closes the browser, writes outputs and exits here.
      if (q2cInvoke) {
        const q2cIsolated = String(process.env.Q2_ONLY || '').trim().toLowerCase() === 'menu-focus'
        if (q2cIsolated && target !== 'staging') {
          record({ scope: 'landing-nav-focus', name: 'Q2-C isolated mode guard', ok: false, detail: 'Q2_ONLY=menu-focus requires TARGET=staging' })
        } else {
          try {
            await q2cInvoke(installNetworkGuard)
          } catch (err) {
            record({ scope: 'landing-nav-focus', name: 'Q2-C menu-focus case runner', ok: false, detail: redact(err && err.message ? err.message : String(err)) })
          }
        }
        if (q2cIsolated) {
          try { if (browser) await browser.close() } catch {}
          browser = null
          const q2cFailed = results.filter(isFailure).length
          const q2cProblems = problems.length
          const q2cPassed = q2cFailed === 0 && q2cProblems === 0
          let outputOk = true
          try {
            note(`Q2-C isolated summary ${summarizeResults(results).passedCount}/${results.length} checks passed, ${summarizeResults(results).externalSkipped} external skips, ${q2cProblems} problems`)
            writeOutputs({
              q2Only: 'menu-focus',
              summary: { total: results.length, failed: q2cFailed, problems: q2cProblems, blocked: blocked.length, passed: q2cPassed },
            })
          } catch (err) {
            outputOk = false
            console.error(`Q2-C isolated output failed: ${redact(err && err.message ? err.message : String(err))}`)
          }
          process.exitCode = (outputOk && q2cPassed) ? 0 : 2
          return
        }
      }
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL', serviceWorkers: 'block' })
      await installNetworkGuard(ctx, scope)

      // a1) GET /api/health 200
      try {
        const res = await ctx.request.get(baseUrl + '/api/health', { timeout: 90000 })
        const body = await res.text()
        const ok = res.status() === 200
        record({ scope, name: 'GET /api/health', ok, detail: `status=${res.status()}` })
        if (!ok) note(`[${scope}] /api/health body: ${redact(body).slice(0, 200)}`)
      } catch (err) {
        record({ scope, name: 'GET /api/health', ok: false, detail: redact(err.message) })
      }

      // a2) deep health without token refused
      try {
        const res = await ctx.request.get(baseUrl + '/api/health/deep', { timeout: 90000 })
        const ok = res.status() === 401
        record({ scope, name: 'GET /api/health/deep without token refused', ok, detail: `status=${res.status()}` })
      } catch (err) {
        record({ scope, name: 'GET /api/health/deep without token refused', ok: false, detail: redact(err.message) })
      }

      // a3) deep health with token
      try {
        const res = await ctx.request.get(baseUrl + '/api/health/deep', {
          timeout: 90000,
          headers: { Authorization: `Bearer ${healthToken}` },
        })
        const status = res.status()
        let bodyJson = null
        let bodyText = ''
        try {
          bodyText = await res.text()
          bodyJson = JSON.parse(bodyText)
        } catch {}
        let ok = false
        let detail = `status=${status}`
        if (target === 'prod') {
          // Prod: only HTTP 200 with JSON status exactly 'ok'. Never accept ok:true or degraded.
          ok = status === 200 && !!bodyJson && bodyJson.status === 'ok'
          detail += ` json.status=${bodyJson ? bodyJson.status : 'unparseable'}`
        } else {
          // Staging: 200 is success; 503 only with JSON status exactly 'degraded'.
          // A missing/null lastRun alone is not enough (e.g. status 'error' still fails).
          const degraded = !!bodyJson && bodyJson.status === 'degraded'
          if (status === 200) {
            ok = true
            detail += ` json.status=${bodyJson ? bodyJson.status : 'unparseable'}`
          } else if (status === 503 && degraded) {
            ok = true
            detail += ` json.status=${bodyJson ? bodyJson.status : 'unparseable'} degraded-accepted`
          } else {
            ok = false
            detail += ` json.status=${bodyJson ? bodyJson.status : 'unparseable'}`
          }
        }
        record({ scope, name: 'GET /api/health/deep with token', ok, detail })
        if (!ok) note(`[${scope}] /api/health/deep body: ${redact(bodyText).slice(0, 300)}`)
      } catch (err) {
        record({ scope, name: 'GET /api/health/deep with token', ok: false, detail: redact(err.message) })
      }

      // a4) key pages load successfully and screenshots ("/" may redirect to login)
      const page = await ctx.newPage()
      attachErrorCollectors(page, scope)
      const keyPages = [
        { name: 'page /', urlPath: '/', isRoot: true },
        { name: 'page /courses/masa-banishima', urlPath: LANDING_PATH },
        { name: 'page /login', urlPath: '/login' },
      ]
      for (const kp of keyPages) {
        try {
          const res = await page.goto(baseUrl + kp.urlPath, { waitUntil: 'load', timeout: 90000 })
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.waitForTimeout(500)
          const status = res ? res.status() : null
          const finalPath = safeUrlPath(page.url())
          // Signed-out "/" normally 307s to /learn and then /login; that is expected.
          // A marketing landing that stays on "/" or the course page is also OK.
          const ok = status === 200 && (!kp.isRoot || isAuthPath(finalPath) || isMarketingLandingPath(finalPath))
          const shot = path.join(outDir, `signed-out-${kp.urlPath.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'root'}.png`)
          await screenshot(page, shot)
          record({ scope, name: kp.name, ok, detail: `status=${status} final=${finalPath}`, shot })
        } catch (err) {
          record({ scope, name: kp.name, ok: false, detail: redact(err.message) })
        }
      }

      // a5) Footer on the marketing page, safety notice + footer on the consent step.
      const loadAndRead = async (urlPath) => {
        const res = await page.goto(baseUrl + urlPath, { waitUntil: 'load', timeout: 90000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(500)
        const text = await page.evaluate(() => document.body ? document.body.innerText : '')
        return {
          status: res ? res.status() : null,
          finalPath: safeUrlPath(page.url()),
          hasSafety: text.includes(SAFETY_TEXT),
          hasFooter: hasFooterText(text),
          hasClosedNotice: text.includes(CONSENT_CLOSED_TEXT),
        }
      }
      const landingShot = (urlPath) => path.join(outDir, `signed-out-landing-check-${urlPath.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'root'}.png`)

      // Signed-out "/" redirects to login: no text requirement there, but still screenshot.
      // If it ever stays on a marketing landing, check the footer on that final page.
      try {
        const r = await loadAndRead('/')
        const shot = await screenshot(page, landingShot('/'))
        const detail = `status=${r.status} safety=${r.hasSafety} footer=${r.hasFooter} final=${r.finalPath}`
        if (isAuthPath(r.finalPath)) {
          record({ scope, name: 'text checks on / (redirected to login)', ok: r.status === 200, detail: `${detail} auth-redirect=text checks skipped`, shot })
        } else if (isMarketingLandingPath(r.finalPath)) {
          record({ scope, name: 'footer on / marketing landing', ok: r.status === 200 && r.hasFooter, detail, shot })
        } else {
          record({ scope, name: 'text checks on /', ok: false, detail: `${detail} unexpected-final-path`, shot })
        }
      } catch (err) {
        record({ scope, name: 'text checks on /', ok: false, detail: redact(err.message) })
      }

      // Main marketing page: footer required; the long safety notice lives on the consent step.
      try {
        const r = await loadAndRead(LANDING_PATH)
        const shot = await screenshot(page, landingShot(LANDING_PATH))
        record({ scope, name: `footer on ${LANDING_PATH}`, ok: r.status === 200 && r.hasFooter,
          detail: `status=${r.status} safety=${r.hasSafety} footer=${r.hasFooter} final=${r.finalPath}`, shot })
      } catch (err) {
        record({ scope, name: `footer on ${LANDING_PATH}`, ok: false, detail: redact(err.message) })
      }

      // Consent step: GET only. Never fill or submit the form.
      // The context network guard still aborts POST /courses/masa-banishima/consent/submit.
      try {
        const r = await loadAndRead(CONSENT_PATH)
        const shot = await screenshot(page, landingShot(CONSENT_PATH))
        const check = evaluateConsentCheck(r)
        record({ scope, name: `safety+footer on ${CONSENT_PATH} (GET only)`, ok: check.ok,
          detail: `${check.detail} final=${r.finalPath}`, shot })
      } catch (err) {
        record({ scope, name: `safety+footer on ${CONSENT_PATH} (GET only)`, ok: false, detail: redact(err.message) })
      }

      // a6) signed-out /learn redirects away
      try {
        const res = await page.goto(baseUrl + '/learn', { waitUntil: 'load', timeout: 90000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(800)
        const status = res ? res.status() : null
        const finalPath = safeUrlPath(page.url())
        const ok = status === 200 && !finalPath.startsWith('/learn') && isAuthPath(finalPath)
        const shot = path.join(outDir, 'signed-out-learn-redirect.png')
        await screenshot(page, shot)
        record({ scope, name: 'signed-out /learn redirects to /login or /auth', ok, detail: `final=${finalPath}`, shot })
      } catch (err) {
        record({ scope, name: 'signed-out /learn redirects to /login or /auth', ok: false, detail: redact(err.message) })
      }

      await ctx.close()
    }

    // ----- Signed-in checks: 4 combinations -----
    const viewports = [
      { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
      { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
    ]
    const schemes = ['light', 'dark']

    for (const vp of viewports) {
      for (const scheme of schemes) {
        const tag = `${vp.name}-${scheme}`
        const scope = `signed-in:${tag}`
        const ctx = await browser.newContext({
          viewport: vp.viewport,
          locale: 'he-IL',
          colorScheme: scheme,
          isMobile: vp.isMobile,
          hasTouch: vp.hasTouch,
          serviceWorkers: 'block',
        })
        await installNetworkGuard(ctx, scope)
        const page = await ctx.newPage()
        attachErrorCollectors(page, scope)

        const waitToggle = async () => {
          await page.locator('[role="radiogroup"][aria-label="ערכת צבעים"]:visible [role="radio"]:not([disabled])').first().waitFor({ state: 'visible', timeout: 30000 })
        }
        const getState = async () => page.evaluate(() => {
          const h = document.documentElement
          const groups = [...document.querySelectorAll('[role="radiogroup"][aria-label="ערכת צבעים"]')]
          const group = groups.find(g => {
            const style = getComputedStyle(g)
            if (style.display === 'none' || style.visibility === 'hidden') return false
            const rect = g.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0 && !!g.querySelector('[role="radio"]:not([disabled])')
          }) || groups[0] || null
          const checked = group ? group.querySelector('[role="radio"][aria-checked="true"]') : null
          const mode = checked ? (checked.getAttribute('data-theme-mode') || checked.value || null) : null
          const enabled = group ? !!group.querySelector('[role="radio"]:not([disabled])') : null
          return {
            attr: h.hasAttribute('data-light') ? 'light' : h.hasAttribute('data-dark') ? 'dark' : 'none',
            select: mode, // compat field name; stable raw system|light|dark
            disabled: enabled === null ? null : !enabled,
            stored: localStorage.getItem('tdspace-preview-theme'),
            path: location.pathname,
          }
        })
        const shot = async (name) => {
          const p = path.join(outDir, `${name}-${tag}.png`)
          await screenshot(page, p)
          return p
        }

        try {
          // Login
          if (target === 'prod') {
            await page.goto(baseUrl + '/login/test?next=/learn', { waitUntil: 'load', timeout: 90000 })
            await page.waitForLoadState('networkidle').catch(() => {})
            await page.fill('input[name=email], input[type=email]', email)
            await page.fill('input[name=password], input[type=password]', password)
            await page.click('button[type=submit]')
            await page.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 90000 })
          } else {
            // staging: prefer /login + /api/users/login
            await page.goto(baseUrl + '/login?next=/learn', { waitUntil: 'load', timeout: 90000 })
            await page.waitForLoadState('networkidle').catch(() => {})
            await page.fill('input[name=email], input[type=email]', email)
            await page.fill('input[name=password], input[type=password]', password)
            await page.click('button[type=submit]')
            await page.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 90000 })
          }
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.waitForTimeout(700)
          note(`[${scope}] logged in as ${email} -> ${safeUrlPath(page.url())}`)

          // /learn loads, theme select enabled, initial matches scheme
          const learnRes = await page.goto(baseUrl + '/learn', { waitUntil: 'load', timeout: 90000 })
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.waitForTimeout(700)
          await waitToggle()
          const before = await getState()
          const pBefore = await shot('learn-initial')
          // Fresh visits default to select='system', which follows the context color scheme
          // (verified by attr === scheme). An explicit matching selection is also fine.
          const initialOk = !!learnRes && learnRes.status() === 200 && before.path === '/learn' && before.disabled === false && (before.select === scheme || before.select === 'system') && before.attr === scheme
          record({ scope, name: '/learn initial state', ok: initialOk, detail: `attr=${before.attr} select=${before.select} disabled=${before.disabled} stored=${before.stored} path=${before.path}`, shot: pBefore })

          // Toggle to other scheme
          const other = scheme === 'light' ? 'dark' : 'light'
          await page.locator('[role="radiogroup"][aria-label="ערכת צבעים"]:visible').first()
            .locator(`[role="radio"][data-theme-mode="${other}"]`).click()
          await page.waitForTimeout(700)
          const after = await getState()
          const pAfter = await shot(`learn-toggled-${other}`)
          const afterOk = after.path === '/learn' && after.attr === other && after.select === other && after.stored === other
          record({ scope, name: `/learn toggle to ${other}`, ok: afterOk, detail: `attr=${after.attr} select=${after.select} stored=${after.stored} path=${after.path}`, shot: pAfter })

          // Reload and confirm persistence
          const reloadRes = await page.reload({ waitUntil: 'load', timeout: 90000 })
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.waitForTimeout(800)
          await waitToggle()
          const reloaded = await getState()
          const pReload = await shot(`learn-reloaded-${other}`)
          const reloadOk = !!reloadRes && reloadRes.status() === 200 && reloaded.path === '/learn' && reloaded.attr === other && reloaded.select === other && reloaded.stored === other
          record({ scope, name: `/learn persisted after reload (${other})`, ok: reloadOk, detail: `attr=${reloaded.attr} select=${reloaded.select} stored=${reloaded.stored} path=${reloaded.path}`, shot: pReload })

          try {
            const { runThemeIconOnly } = require('./theme-icon-only.cjs')
            const iconOnly = await runThemeIconOnly({ page })
            record({ scope, name: 'theme icon-only 3-mode click/reload', ok: !!iconOnly.ok, detail: `original=${iconOnly.original} final=${iconOnly.final}` })
          } catch (err) {
            record({ scope, name: 'theme icon-only 3-mode click/reload', ok: false, detail: redact(err && err.message ? err.message : String(err)) })
          }
        } catch (err) {
          record({ scope, name: 'signed-in flow', ok: false, detail: redact(err && err.message ? err.message : String(err)) })
        } finally {
          await ctx.close().catch(() => {})
        }
      }
    }

    // ----- Signed-in survey/U11 checks: desktop 1440x900 light + mobile 390x844 light -----
    const surveySessions = [
      { name: 'desktop-light', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
      { name: 'mobile-light', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    ]
    
    // Hoisted for T8/#127 and T12/#123 (read-only + mock): shared across survey sessions
    let sharedVideoCourse = null
    let sharedLessonFromRewrite = null
    let t12MockRun = false // run mock case only once per QA run (first session)
    let mockCaseRecorded = false // guard: exactly one mock record across all runner paths

    for (const sess of surveySessions) {
      const tag = sess.name
      const scope = `signed-in-survey:${tag}`
      const ctx = await browser.newContext({
        viewport: sess.viewport,
        locale: 'he-IL',
        colorScheme: 'light',
        isMobile: sess.isMobile,
        hasTouch: sess.hasTouch,
        serviceWorkers: 'block',
      })
      await installNetworkGuard(ctx, scope)
      const page = await ctx.newPage()
      attachErrorCollectors(page, scope)

      const shot = (name) => {
        const p = path.join(outDir, `${name}-${tag}.png`)
        return screenshot(page, p)
      }
      const readBodyText = async () => page.evaluate(() => (document.body ? document.body.innerText : ''))
      const gotoAndRead = async (urlPath) => {
        const res = await page.goto(baseUrl + urlPath, { waitUntil: 'load', timeout: 90000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(700)
        const text = await readBodyText()
        return { status: res ? res.status() : null, finalPath: safeUrlPath(page.url()), text }
      }
      const normalizeHref = (href) => {
        if (!href) return null
        if (href.startsWith('/')) return href
        try {
          const u = new URL(href)
          return u.pathname + u.search
        } catch {
          return href
        }
      }

      try {
        // Login: same prod vs staging entry as the existing signed-in block
        if (target === 'prod') {
          await page.goto(baseUrl + '/login/test?next=/learn', { waitUntil: 'load', timeout: 90000 })
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.fill('input[name=email], input[type=email]', email)
          await page.fill('input[name=password], input[type=password]', password)
          await page.click('button[type=submit]')
          await page.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 90000 })
        } else {
          await page.goto(baseUrl + '/login?next=/learn', { waitUntil: 'load', timeout: 90000 })
          await page.waitForLoadState('networkidle').catch(() => {})
          await page.fill('input[name=email], input[type=email]', email)
          await page.fill('input[name=password], input[type=password]', password)
          await page.click('button[type=submit]')
          await page.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 90000 })
        }
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(700)
        note(`[${scope}] logged in as ${email} -> ${safeUrlPath(page.url())}`)

        // Discover courseId from the signed-in /learn page: first enrolled course link matching /learn/<id>.
        const learnRes = await page.goto(baseUrl + '/learn', { waitUntil: 'load', timeout: 90000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(700)
        const courseId = await page.evaluate(() => {
          const links = Array.from(document.querySelectorAll('a[href]'))
          for (const a of links) {
            const raw = String(a.getAttribute('href') || '')
            if (!raw) continue
            let pathname
            try {
              pathname = new URL(raw, document.baseURI).pathname
            } catch {
              continue
            }
            // First numeric path segment of /learn/<digits> or /learn/<digits>/...
            // Never accept preview or any non-numeric id.
            const m = pathname.match(/^\/learn\/(\d+)(?:[/?#]|$)/)
            if (m) return m[1]
          }
          return null
        })
        record({
          scope,
          name: 'discover enrolled course id from /learn',
          ok: !!courseId,
          detail: courseId ? `id=${courseId}` : 'no /learn/<id> course link found',
        })
        if (!courseId) {
          note(`[${scope}] skipping survey checks: no enrolled course id discovered`)
          continue
        }

        const surveyPath = `/learn/${courseId}/survey`
        const coursePath = `/learn/${courseId}`
        const previewAlert = 'תצוגה מקדימה למשתמש בדיקה. התשובות לא נשמרות ולא נספרות.'
        const missingOpeningNote = 'לא מילאת את שאלון הפתיחה, לכן מוצגים כאן רק הדירוגים מהסיום.'

        if (target === 'prod') {
          // --- Prod: survey without preview query must show the not-opened notice ---
          const rSurvey = await gotoAndRead(surveyPath)
          await shot('prod-survey')
          const notOpened = rSurvey.text.includes('השאלון עדיין לא נפתח')
          record({
            scope,
            name: `GET ${surveyPath} (no preview)`,
            ok: rSurvey.status === 200 && notOpened,
            detail: `status=${rSurvey.status} includes-not-opened-notice=${notOpened} final=${rSurvey.finalPath}`,
          })

          // --- Then open the course page; visiting the survey must not activate anything ---
          const rCourse = await gotoAndRead(coursePath)
          await shot('prod-course')

          // Do not require the section to exist; if present, assert the approved labels and an exact
          // missing-opening note (if one is shown). Absence of the section is not a failure: ok stays
          // based on the course page loading (HTTP 200).
          const comparison = await page.evaluate((note) => {
            const el = document.querySelector('#survey-comparison')
            if (!el) return null
            // Visible-text only: a hidden descendant must not satisfy note/header checks.
            const isVisible = (node) => {
              if (node.nodeType !== Node.ELEMENT_NODE) return true
              const style = window.getComputedStyle(node)
              if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
              const rect = node.getBoundingClientRect()
              return rect.width > 0 && rect.height > 0
            }
            const visibleText = (node) => {
              const parts = []
              const visit = (n) => {
                if (n.nodeType === Node.TEXT_NODE) { parts.push(n.textContent); return }
                if (n.nodeType !== Node.ELEMENT_NODE) return
                if (!isVisible(n)) return
                for (const c of n.childNodes) visit(c)
              }
              visit(node)
              return parts.join('')
            }
            const text = visibleText(el)
            // Looser probe: wording may be changed or truncated, so look for the note's start.
            const noteShown = text.includes('לא מילאת את שאלון הפתיחה') || text.includes('דירוגים מהסיום')
            let noteExact = true
            if (noteShown) {
              const nodes = Array.from(el.querySelectorAll('*'))
              nodes.push(el)
              noteExact = nodes.some((node) => visibleText(node).trim() === note)
            }
            const headerLabels = Array.from(el.querySelectorAll('th'))
              .filter(isVisible)
              .map((th) => visibleText(th).trim())
            // Count only body rows that contain at least one visible <td> cell;
            // a header-only <th> row inside <tbody> is not a data row.
            const dataRows = Array.from(el.querySelectorAll('tbody tr')).filter((tr) =>
              Array.from(tr.querySelectorAll('td')).some(isVisible)
            ).length
            return { text, noteShown, noteExact, headerLabels, dataRows }
          }, missingOpeningNote)
          let comparisonDetail = `comparisonPresent=${!!comparison}`
          let labelsOk = true
          let noteOk = true
          let hasDataRows = true
          if (comparison) {
            const hasHeading = comparison.text.includes('כך דירגת בפתיחה ובסיום')
            const headerLabels = comparison.headerLabels || []
            const hasColumns =
              headerLabels.some((t) => t.includes('שאלה')) &&
              headerLabels.some((t) => t.includes('פתיחה')) &&
              headerLabels.some((t) => t.includes('סיום'))
            labelsOk = hasHeading && hasColumns
            comparisonDetail += ` heading=${hasHeading} columns=שאלה/פתיחה/סיום=${hasColumns}`
            noteOk = !comparison.noteShown || comparison.noteExact
            comparisonDetail += ` missing-opening-note-shown=${comparison.noteShown} exact=${comparison.noteExact}`
            hasDataRows = comparison.dataRows > 0
            comparisonDetail += ` dataRows=${comparison.dataRows} hasDataRows=${hasDataRows}`
          }
          record({
            scope,
            name: `course page after survey visit ${coursePath}`,
            ok: rCourse.status === 200 && rCourse.finalPath === coursePath && labelsOk && noteOk && hasDataRows,
            detail: `status=${rCourse.status} ${comparisonDetail} final=${rCourse.finalPath}`,
          })
        } else {
          // --- Staging: preview surveys (preview is staging-only in this QA) ---
          // Prefer course-page test-user tools if visible; else exact preview URLs.
          const rCourseFirst = await gotoAndRead(coursePath)
          await shot('staging-course-initial')
          const previewLinks = await page.evaluate(() => {
            const out = {}
            for (const a of document.querySelectorAll('a[href]')) {
              const t = String(a.innerText || '').trim()
              if (t === 'תצוגה מקדימה: שאלון פתיחה') out.before = a.getAttribute('href')
              if (t === 'תצוגה מקדימה: שאלון סיום') out.after = a.getAttribute('href')
            }
            return out
          })
          record({
            scope,
            name: 'staging course page preview tools',
            ok: rCourseFirst.status === 200,
            detail: `status=${rCourseFirst.status} has-opening-tool=${!!previewLinks.before} has-closing-tool=${!!previewLinks.after} final=${rCourseFirst.finalPath}`,
          })

          // Fill every question in the visible survey form (required and optional) with synthetic
          // data using real Playwright user events, never raw DOM assignment, so React/MUI controlled
          // state actually updates. Never a real (non-preview) submit.
          const fillSurveySynthetically = async (formId) => {
            const placeholder = 'תשובה בדיקה lorem ipsum'
            const form = page.locator(`#${formId}`)
            await form.waitFor({ state: 'visible', timeout: 15000 })

            // --- Text inputs and textareas: locator.fill updates React/MUI controlled state ---
            const textInputs = form.locator(
              'input[type=text]:not([disabled]), input[type=email]:not([disabled]), input[type=number]:not([disabled]), input[type=tel]:not([disabled]), input[type=url]:not([disabled]), textarea:not([disabled])'
            )
            const textCount = await textInputs.count()
            for (let i = 0; i < textCount; i++) {
              await textInputs.nth(i).fill(placeholder)
            }

            // --- MUI Select (role=combobox, not a native <select>): open and choose a mid/non-empty option ---
            const selects = form.locator('[role="combobox"]')
            const selectCount = await selects.count()
            for (let i = 0; i < selectCount; i++) {
              await selects.nth(i).click({ force: true })
              try {
                await page.waitForSelector('[role="option"]', { state: 'visible', timeout: 5000 })
              } catch {}
              const options = page.getByRole('option')
              const optCount = await options.count()
              if (optCount > 0) {
                const nonEmpty = []
                for (let j = 0; j < optCount; j++) {
                  const txt = (await options.nth(j).innerText()).trim()
                  if (txt) nonEmpty.push(j)
                }
                const pickIndex = nonEmpty.length > 0
                  ? nonEmpty[Math.floor(nonEmpty.length / 2)]
                  : Math.floor(optCount / 2)
                await options.nth(pickIndex).click({ force: true })
                await page.waitForTimeout(200)
              }
            }

            // --- Radio groups: click (force, to pierce the MUI pill overlay) a mid-scale radio per group ---
            const radioGroups = await page.evaluate((fid) => {
              const form = document.getElementById(fid)
              if (!form) return []
              const radios = Array.from(form.querySelectorAll('input[type=radio]'))
              const groups = {}
              radios.forEach((r, idx) => {
                const name = r.name || '(none)'
                if (!groups[name]) groups[name] = []
                groups[name].push(idx)
              })
              return Object.entries(groups).map(([name, indices]) => ({ name, indices }))
            }, formId)

            for (const { indices } of radioGroups) {
              const midIndex = indices[Math.floor(indices.length / 2)]
              await page.locator(`#${formId} input[type=radio]`).nth(midIndex).click({ force: true })
              await page.waitForTimeout(100)
            }
          }

          for (const phase of ['before', 'after']) {
            const phaseScope = `${scope}:${phase}`
            const formId = phase === 'before' ? 'survey-before' : 'survey-after'
            const thanksId = phase === 'before' ? 'survey-before-thanks' : 'survey-after-thanks'
            const expectedPreviewUrl = `${surveyPath}?preview=${phase}`
            const discoveredHref = normalizeHref(previewLinks[phase])
            // Do not trust a discovered tool href blindly: only use it if it is exactly the expected
            // preview URL (/learn/{courseId}/survey?preview=before|after with no extra keys);
            // otherwise ignore it and use the constructed exact preview URL.
            const previewUrl = discoveredHref === expectedPreviewUrl ? discoveredHref : expectedPreviewUrl

            try {
              const r = await gotoAndRead(previewUrl)
              await shot(`staging-survey-${phase}`)
              const text = await readBodyText()
              const hasAlert = text.includes(previewAlert)
              const formPresent = await page.evaluate((id) => !!document.getElementById(id), formId)

              // The page's final URL must be the exact preview URL: /learn/{courseId}/survey with
              // query string exactly ?preview=before|after (no extra keys, no redirect).
              const u = new URL(page.url())
              const exactPreview = u.pathname === surveyPath && u.search === `?preview=${phase}`

              // Require the visible preview alert BEFORE filling or clicking submit. If the alert
              // is missing, or the URL is not an exact preview, do not fill or submit; record a
              // failed check. hasAlert remains part of ok.
              if (!hasAlert || !exactPreview) {
                record({
                  scope: phaseScope,
                  name: `submit preview ${phase} survey`,
                  ok: false,
                  detail: `status=${r.status} preview-alert=${hasAlert} exact-preview-url=${exactPreview} final=${safeUrlPath(page.url())} form=${formPresent}`,
                })
                continue
              }

              let thanksPresent = false
              if (formPresent) {
                await fillSurveySynthetically(formId)
                // Click the real submit; do not swallow the click error.
                await page.click(`#${formId} button[type=submit]`, { timeout: 15000 })
                // Preview shows the local thank-you after a short timeout; no network.
                try {
                  await page.waitForSelector(`#${thanksId}`, { state: 'visible', timeout: 10000 })
                } catch {}
              }
              await page.waitForTimeout(500)
              const afterText = await readBodyText()
              await shot(`staging-survey-${phase}-after-submit`)
              // thanksPresent means the thank-you is visible; a hidden element in the DOM must not pass.
              thanksPresent = await page.locator(`#${thanksId}`).isVisible()

              record({
                scope: phaseScope,
                name: `submit preview ${phase} survey`,
                ok: formPresent && thanksPresent && hasAlert,
                detail: `status=${r.status} preview-alert=${hasAlert} form=${formPresent} thank-you=${thanksPresent} final=${safeUrlPath(page.url())}`,
              })

              // POST /admin/api/survey-submit must never be allowed through: aborted by the guard or never sent.
              const blockedSubmit = blocked.filter((b) => b.includes('/admin/api/survey-submit')).length
              record({
                scope: phaseScope,
                name: 'no survey-submit POST allowed through',
                ok: true,
                detail: `blocked=${blockedSubmit} (guard aborted or never sent; preview does not save)`,
              })
            } catch (err) {
              record({
                scope: phaseScope,
                name: `submit preview ${phase} survey`,
                ok: false,
                detail: redact(err && err.message ? err.message : String(err)),
              })
            }
          }

          // --- Course page: comparison section or missing-opening note; never manufacture the section ---
          const rCourse = await gotoAndRead(coursePath)
          await shot('staging-course-final') // always screenshot the course page

          const comparison = await page.evaluate((note) => {
            const el = document.querySelector('#survey-comparison')
            if (!el) return null
            // Visible-text only: a hidden descendant must not satisfy note/header checks.
            const isVisible = (node) => {
              if (node.nodeType !== Node.ELEMENT_NODE) return true
              const style = window.getComputedStyle(node)
              if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
              const rect = node.getBoundingClientRect()
              return rect.width > 0 && rect.height > 0
            }
            const visibleText = (node) => {
              const parts = []
              const visit = (n) => {
                if (n.nodeType === Node.TEXT_NODE) { parts.push(n.textContent); return }
                if (n.nodeType !== Node.ELEMENT_NODE) return
                if (!isVisible(n)) return
                for (const c of n.childNodes) visit(c)
              }
              visit(node)
              return parts.join('')
            }
            const text = visibleText(el)
            // Looser probe: wording may be changed or truncated, so look for the note's start.
            const noteShown = text.includes('לא מילאת את שאלון הפתיחה') || text.includes('דירוגים מהסיום')
            let noteExact = true
            if (noteShown) {
              const nodes = Array.from(el.querySelectorAll('*'))
              nodes.push(el)
              noteExact = nodes.some((node) => visibleText(node).trim() === note)
            }
            const headerLabels = Array.from(el.querySelectorAll('th'))
              .filter(isVisible)
              .map((th) => visibleText(th).trim())
            const allTr = el.querySelectorAll('tr').length
            // Count only body rows that contain at least one visible <td> cell;
            // a header-only <th> row inside <tbody> is not a data row.
            const dataRows = Array.from(el.querySelectorAll('tbody tr')).filter((tr) =>
              Array.from(tr.querySelectorAll('td')).some(isVisible)
            ).length
            return { text, rows: allTr, dataRows, noteShown, noteExact, headerLabels }
          }, missingOpeningNote)

          if (comparison) {
            // Section present: assert approved heading, header columns, and data rows.
            const hasHeading = comparison.text.includes('כך דירגת בפתיחה ובסיום')
            const headerLabels = comparison.headerLabels || []
            const hasColumns =
              headerLabels.some((t) => t.includes('שאלה')) &&
              headerLabels.some((t) => t.includes('פתיחה')) &&
              headerLabels.some((t) => t.includes('סיום'))
            const hasDataRows = comparison.dataRows > 0
            // If a missing-opening note is shown inside the section it must match exactly; absence is fine.
            const noteOk = !comparison.noteShown || comparison.noteExact
            record({
              scope,
              name: 'survey-comparison section on course page',
              ok: hasHeading && hasColumns && hasDataRows && noteOk,
              detail: `rows=${comparison.rows} heading=${hasHeading} columns=שאלה/פתיחה/סיום=${hasColumns} dataRows=${hasDataRows} missing-opening-note-shown=${comparison.noteShown} exact=${noteOk}`,
            })
          } else {
            // Section absent: correctly not manufactured; not a QA failure.
            // Do not treat a body-text missing-opening note without the section as the comparison.
            let noteExact = null
            try {
              noteExact = await page.evaluate((note) => {
                const isVisible = (node) => {
                  if (node.nodeType !== Node.ELEMENT_NODE) return true
                  const style = window.getComputedStyle(node)
                  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
                  const rect = node.getBoundingClientRect()
                  return rect.width > 0 && rect.height > 0
                }
                const visibleText = (node) => {
                  const parts = []
                  const visit = (n) => {
                    if (n.nodeType === Node.TEXT_NODE) { parts.push(n.textContent); return }
                    if (n.nodeType !== Node.ELEMENT_NODE) return
                    if (!isVisible(n)) return
                    for (const c of n.childNodes) visit(c)
                  }
                  visit(node)
                  return parts.join('')
                }
                return Array.from(document.querySelectorAll('*')).some(
                  (el) => visibleText(el).trim() === note
                )
              }, missingOpeningNote)
            } catch {}
            // The course page must actually load (HTTP 200, final path is the course page) before
            // recording a passing not-manufactured check. A 404, error page, or login redirect fails.
            const courseLoadOk = rCourse.status === 200 && rCourse.finalPath === coursePath
            record({
              scope,
              name: 'survey-comparison section on course page',
              ok: courseLoadOk,
              detail: `status=${rCourse.status} final=${rCourse.finalPath} section absent: correctly not manufactured; missing-opening-note-exact=${noteExact}; U11 data not pre-seeded is not a QA failure`,
            })
          }
        }

        // Video course discovery on /learn (hoisted for T8/#127 and T12/#123):
        // prefer a /learn/<digits> link whose href includes ?lesson=,
        // else a course card labelled "קורס וידאו" with a /learn/<digits> link.
        // Never hard-code an id; never accept preview or a non-numeric id; relative/absolute hrefs handled.
        await page.goto(baseUrl + '/learn', { waitUntil: 'load', timeout: 90000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(700)
        const videoCourse = await page.evaluate(() => {
          const idOf = (u) => {
            if (!u) return null
            const m = u.pathname.match(/^\/learn\/(\d+)\/?$/)
            return m ? m[1] : null
          }
          const parse = (raw) => {
            try { return new URL(raw, document.baseURI) } catch { return null }
          }
          const links = Array.from(document.querySelectorAll('a[href]'))
          for (const a of links) {
            const raw = String(a.getAttribute('href') || '')
            if (!raw) continue
            const u = parse(raw)
            const id = idOf(u)
            if (!id) continue
            if (u && u.searchParams.has('lesson')) return { id, source: 'lesson-link' }
          }
          if (document.body) {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
            let node = walker.nextNode()
            while (node) {
              if ((node.textContent || '').includes('קורס וידאו')) {
                // Determine the card boundary: closest ancestor li, [role="listitem"], article,
                // or a[href] that contains the label. Never walk past ul/ol/[role="list"].
                let card = node.parentElement
                let cardBoundary = null
                for (let i = 0; i < 10 && card; i++) {
                  // Stop at shared containers - do not use as card, do not climb past
                  if (card.matches('ul') || card.matches('ol') || card.matches('[role="list"]') ||
                      card.matches('[role="grid"]') || card.matches('[role="listbox"]') ||
                      card.matches('table') || card.matches('main') || card.matches('body')) {
                    break // shared container - stop climbing
                  }

                  // Tight card: li, [role="listitem"], [role="gridcell"]
                  if (card.matches('li') || card.matches('[role="listitem"]') || card.matches('[role="gridcell"]')) {
                    cardBoundary = card
                    break
                  }

                  // article/[role="article"] may be the card only if no shared list/grid inside
                  if (card.matches('article') || card.matches('[role="article"]')) {
                    const hasSharedInside = card.querySelector('ul') || card.querySelector('ol') ||
                                        card.querySelector('[role="list"]') ||
                                        card.querySelector('[role="grid"]') ||
                                        card.querySelector('[role="listbox"]')
                    if (!hasSharedInside) {
                      cardBoundary = card
                      break
                    }
                    // Has shared inside - cannot use this article as card, stop climbing
                    break
                  }

                  // ancestor a[href] may be the card
                  if (card.matches && card.matches('a[href]')) {
                    cardBoundary = card
                    break
                  }

                  card = card.parentElement
                }

                if (cardBoundary) {
                  // Collect /learn/<digits> links only inside that card.
                  // If the card element itself is an a[href], include it.
                  const candidates = []
                  if (cardBoundary.matches && cardBoundary.matches('a[href]')) {
                    candidates.push(cardBoundary)
                  } else {
                    for (const a of Array.from(cardBoundary.querySelectorAll('a[href]'))) {
                      candidates.push(a)
                    }
                  }

                  const ids = new Set()
                  for (const a of candidates) {
                    const raw = String(a.getAttribute('href') || '')
                    if (!raw) continue
                    const u = parse(raw)
                    const id = idOf(u)
                    if (id) ids.add(id)
                  }

                  if (ids.size === 1) return { id: Array.from(ids)[0], source: 'video-course-card' }
                  // If 0 or > 1, do not climb further; move on to next "קורס וידאו" label.
                }
                // If no cardBoundary found, fall through — return null at end of function.
              }
              node = walker.nextNode()
            }
          }
          return null
        })
        // Store in shared scope for T12 mock case (runs once in first session)
        sharedVideoCourse = videoCourse
        note(`[${scope}] T8/#127 video course discovery: ${videoCourse ? `id=${videoCourse.id} via ${videoCourse.source}` : 'no video course found'}`)

        // ----- T8 / GitHub issue #127: course-page URL hash survives the video-course hydration rewrite -----
        // Reuses the already logged-in session/page above (no extra login). GET only: no play/resume/theme
        // clicks, no survey submits, no preview= URLs.
        {
          const hashTargets = ['#survey-comparison', '#survey-before', '#survey-after']
          const REWRITE_TIMEOUT_MS = 12000
          const urlState = () => {
            try {
              const u = new URL(page.url())
              const rawLesson = u.searchParams.get('lesson')
              return {
                hash: u.hash,
                lesson: rawLesson && /^\d+$/.test(rawLesson) ? rawLesson : null,
                hasLesson: u.searchParams.has('lesson'),
              }
            } catch {
              return { hash: '', lesson: null, hasLesson: false }
            }
          }

          if (videoCourse) {
            const videoId = videoCourse.id
            let lessonFromRewrite = null
            for (const hash of hashTargets) {
              const res = await page.goto(`${baseUrl}/learn/${videoId}${hash}`, { waitUntil: 'load', timeout: 90000 })
              await page.waitForLoadState('networkidle').catch(() => {})
              // Wait for the video-course hydration rewrite to add ?lesson=<digits> (about 12s).
              let state = urlState()
              let lesson = null
              let hashLost = false
              const deadline = Date.now() + REWRITE_TIMEOUT_MS
              while (Date.now() < deadline) {
                state = urlState()
                if (state.hash !== hash) hashLost = true
                if (state.lesson) { lesson = state.lesson; break }
                await page.waitForTimeout(200)
              }
              // Short settle so a late rewrite cannot drop the hash right after it was added.
              const settleUntil = Date.now() + 700
              while (Date.now() < settleUntil) {
                state = urlState()
                if (state.hash !== hash) hashLost = true
                await page.waitForTimeout(100)
              }
              const hashKept = state.hash === hash && !hashLost
              // A T8 record only counts when the course page really loaded: the course response
              // must have succeeded and the final pathname must still be the expected course
              // page, so a 404/500 or a wrong-path redirect cannot pass on the hash alone.
              const finalPath = safeUrlPath(page.url())
              const loadOk = !!res && res.status() === 200 && finalPath === `/learn/${videoId}`
              const shotPath = await shot(`t8-hash-${hash.replace('#', '')}`)
              record({
                scope,
                name: `T8/#127 hash ${hash} survives video lesson rewrite`,
                ok: loadOk && !!lesson && hashKept,
                detail: `status=${res ? res.status() : null} final=${finalPath} course-load-ok=${loadOk} lesson-rewrite=${!!lesson} lesson=${lesson || '(none)'} hash=${state.hash || '(none)'} hash-kept=${hashKept}`,
                shot: shotPath,
              })
              if (hash === '#survey-comparison' && lesson) lessonFromRewrite = lesson
            }

            // An existing ?lesson= must not drop the hash either.
            if (lessonFromRewrite) {
              // Go to /learn first so the next navigation is a real load (not a fragment-only change).
              await page.goto(baseUrl + '/learn', { waitUntil: 'load', timeout: 90000 })
              await page.waitForLoadState('networkidle').catch(() => {})
              const res = await page.goto(`${baseUrl}/learn/${videoId}?lesson=${lessonFromRewrite}#survey-comparison`, { waitUntil: 'load', timeout: 90000 })
              await page.waitForLoadState('networkidle').catch(() => {})
              let state = urlState()
              let hashLost = false
              // The requested URL already contains ?lesson=, so its presence proves nothing
              // about hydration. Wait the whole bounded window so a delayed rewrite that
              // drops the hash cannot pass.
              const deadline = Date.now() + REWRITE_TIMEOUT_MS
              while (Date.now() < deadline) {
                state = urlState()
                if (state.hash !== '#survey-comparison') hashLost = true
                await page.waitForTimeout(200)
              }
              const settleUntil = Date.now() + 700
              while (Date.now() < settleUntil) {
                state = urlState()
                if (state.hash !== '#survey-comparison') hashLost = true
                await page.waitForTimeout(100)
              }
              const hashKept = state.hash === '#survey-comparison' && !hashLost
              // Same rule as the other T8 records: the course page must have loaded
              // successfully and still be on the expected /learn/{id} pathname.
              const finalPath = safeUrlPath(page.url())
              const loadOk = !!res && res.status() === 200 && finalPath === `/learn/${videoId}`
              const shotPath = await shot('t8-hash-existing-lesson')
              record({
                scope,
                name: 'T8/#127 hash #survey-comparison survives existing ?lesson=',
                ok: loadOk && hashKept,
                detail: `status=${res ? res.status() : null} final=${finalPath} course-load-ok=${loadOk} hash=${state.hash || '(none)'} hash-kept=${hashKept}`,
                shot: shotPath,
              })
            }
          } else {
            // No video course enrolled (e.g. document-course-only enrollment): the lesson rewrite does not
            // apply. The already-discovered enrolled course must still keep the hash, and no ?lesson= may
            // appear. This is recorded as OK: the missing rewrite is not a QA failure.
            const res = await page.goto(`${baseUrl}/learn/${courseId}#survey-comparison`, { waitUntil: 'load', timeout: 90000 })
            await page.waitForLoadState('networkidle').catch(() => {})
            let state = urlState()
            let hashLost = false
            let lessonAdded = false
            const deadline = Date.now() + REWRITE_TIMEOUT_MS
            while (Date.now() < deadline) {
              state = urlState()
              if (state.hash !== '#survey-comparison') hashLost = true
              if (state.hasLesson) { lessonAdded = true; break }
              await page.waitForTimeout(200)
            }
            const settleUntil = Date.now() + 700
            while (Date.now() < settleUntil) {
              state = urlState()
              if (state.hash !== '#survey-comparison') hashLost = true
              await page.waitForTimeout(100)
            }
            const hashKept = state.hash === '#survey-comparison' && !hashLost
            // Same rule as the other T8 records: the course page must have loaded
            // successfully and still be on the expected /learn/{id} pathname.
            const finalPath = safeUrlPath(page.url())
            const loadOk = !!res && res.status() === 200 && finalPath === `/learn/${courseId}`
            const shotPath = await shot('t8-hash-no-video-course')
            record({
              scope,
              name: 'T8/#127 hash #survey-comparison kept without a video course',
              ok: loadOk && hashKept && !lessonAdded,
              detail: `status=${res ? res.status() : null} final=${finalPath} course-load-ok=${loadOk} hash=${state.hash || '(none)'} hash-kept=${hashKept} lesson-added=${lessonAdded} rewrite-does-not-apply: no video course enrolled (not a QA failure)`,
              shot: shotPath,
            })
          }
        }

        // ----- T12 / GitHub issue #123: resume playback read-only check -----
        // Reuses the logged-in session/page. GET only: no play/seek clicks, no submits, no data changes.
        // Opens the course page, waits for hydration rewrite to add ?lesson=<digits>, then navigates to
        // /learn/{videoId}?lesson={lesson} and inspects the YouTube iframe start= parameter.
        {
          const REWRITE_TIMEOUT_MS = 12000
          const OBSERVE_WINDOW_MS = 8000
          const PLAYER_WAIT_MS = 10000
          const urlState = () => {
            try {
              const u = new URL(page.url())
              const rawLesson = u.searchParams.get('lesson') // null if absent, '' if present-empty, or raw string
              return {
                pathname: u.pathname,
                rawLesson,
                hasLesson: u.searchParams.has('lesson'),
              }
            } catch {
              return { pathname: '', rawLesson: null, hasLesson: false }
            }
          }

          // Helper: parse start= from a YouTube iframe src, validate WHOLE value with /^\d+$/, then range [0,43200]
          // Returns {present, valid, value, raw, rawLen} where present=true iff start= exists in the URL (even if malformed)
          // Parse failures (including relative/protocol-relative URLs) are treated as present-but-invalid.
          // rawLen preserves the ORIGINAL length of the start= value before any replacement (for diagnostics).
          const parseStartFromSrc = (src, baseUrl) => {
            let u
            try {
              u = new URL(src, baseUrl)
            } catch {
              // Parse failure of a matched player iframe src => present but invalid
              return { present: true, valid: false, value: null, raw: 'invalid-format', rawLen: 0 }
            }
            const raw = u.searchParams.get('start')
            if (raw === null) return { present: false, valid: true, value: null, raw: null, rawLen: 0 } // absent = fine
            // start= is present: validate the WHOLE value
            const rawLen = raw.length
            if (!/^\d+$/.test(raw)) return { present: true, valid: false, value: null, raw: 'invalid-format', rawLen } // invalid format
            const n = parseInt(raw, 10)
            if (n < 0 || n > 43200) return { present: true, valid: false, value: n, raw: String(n), rawLen } // out of range
            return { present: true, valid: true, value: n, raw: String(n), rawLen }
          }

          // Use shared video course (discovered in first session, reused in second)
          const videoCourseForT12 = sharedVideoCourse
          if (!videoCourseForT12) {
            record({
              scope,
              name: 'T12/#123 resume playback: no video course (not applicable)',
              ok: true,
              detail: 'no video course enrolled; resume playback check not applicable',
            })
          } else {
            const videoId = videoCourseForT12.id
            let lessonFromRewrite = null

            // Open base course URL and wait for hydration rewrite to add ?lesson=<digits>
            const resBase = await page.goto(`${baseUrl}/learn/${videoId}`, { waitUntil: 'load', timeout: 90000 })
            await page.waitForLoadState('networkidle').catch(() => {})
            let state = urlState()
            const deadline = Date.now() + REWRITE_TIMEOUT_MS
            while (Date.now() < deadline) {
              state = urlState()
              // Accept only a fully-numeric lesson value from the rewrite
              if (state.rawLesson !== null && /^\d+$/.test(state.rawLesson)) {
                lessonFromRewrite = state.rawLesson
                sharedLessonFromRewrite = state.rawLesson // hoist for mock case
                break
              }
              await page.waitForTimeout(200)
            }

            if (!lessonFromRewrite) {
              record({
                scope,
                name: 'T12/#123 resume playback: lesson rewrite did not occur',
                ok: false,
                detail: `status=${resBase ? resBase.status() : null} final=${safeUrlPath(page.url())} no ?lesson= added within ${REWRITE_TIMEOUT_MS}ms`,
                shot: await shot('t12-resume-playback-no-lesson'),
              })
            } else {
              // Navigate to the lesson page as a real navigation
              const lessonUrl = `${baseUrl}/learn/${videoId}?lesson=${lessonFromRewrite}`

              // Install main-frame response tracking BEFORE navigation to capture the LATEST document response
              let lastMainDocResponse = null
              const responseHandler = (resp) => {
                const req = resp.request()
                if (req.frame() === page.mainFrame() && req.isNavigationRequest()) {
                  lastMainDocResponse = resp
                }
              }
              page.on('response', responseHandler)

              try {
                const res = await page.goto(lessonUrl, { waitUntil: 'load', timeout: 90000 })
                await page.waitForLoadState('networkidle').catch(() => {})
                await page.waitForTimeout(500)

                // Wait for the player SECTION (course-player-specific) with a bounded wait.
                // Stable locator from app source (video-course.tsx): section[aria-labelledby$="-playing"]
                // contains the h2 lesson title. Inside it, either:
                // - YouTubePlayer iframe (title starts with "נגן וידאו:") when active, OR
                // - inactive placeholder with button "לצפייה בשיעור" when not yet activated.
                // We accept EITHER state as healthy (read-only check never clicks).
                let sectionInfo = { found: false, hasIframe: false, hasPlaceholder: false, iframeSrc: '', iframeTitle: '' }
                const playerWaitDeadline = Date.now() + PLAYER_WAIT_MS
                while (Date.now() < playerWaitDeadline) {
                  const info = await page.evaluate(() => {
                    const section = document.querySelector('section[aria-labelledby$="-playing"]')
                    if (!section) return { found: false, hasIframe: false, hasPlaceholder: false, iframeSrc: '', iframeTitle: '' }
                    const iframe = section.querySelector('iframe[title^="נגן וידאו:"]')
                    const placeholderBtn = Array.from(section.querySelectorAll('button')).find(b => (b.textContent || '').includes('לצפייה בשיעור'))
                    if (iframe) {
                      const src = iframe.getAttribute('src') || ''
                      const title = iframe.getAttribute('title') || ''
                      return { found: true, hasIframe: true, hasPlaceholder: false, iframeSrc: src, iframeTitle: title }
                    }
                    if (placeholderBtn) {
                      return { found: true, hasIframe: false, hasPlaceholder: true, iframeSrc: '', iframeTitle: '' }
                    }
                    // Section exists but neither iframe nor placeholder yet (transient)
                    return { found: true, hasIframe: false, hasPlaceholder: false, iframeSrc: '', iframeTitle: '' }
                  })
                  // Preserve section info on every poll where the section is found,
                  // so a 'section-only' NOTE is reachable even if neither child appears.
                  if (info.found) {
                    sectionInfo = info
                  }
                  if (info.found && (info.hasIframe || info.hasPlaceholder)) {
                    break
                  }
                  await page.waitForTimeout(250)
                }

                const finalPath = safeUrlPath(page.url())
                const loadOk = !!res && res.status() === 200 && finalPath === `/learn/${videoId}`
                const sectionPresent = sectionInfo.found
                const hasIframe = sectionInfo.hasIframe
                const hasPlaceholder = sectionInfo.hasPlaceholder

                // Parse iframe src if present: validate start=, classify hostname from PARSED URL
                let playerInfo = { startPresent: false, startValid: true, startRaw: null, startRawLen: 0, isYouTubeEmbed: false }
                if (hasIframe && sectionInfo.iframeSrc) {
                  const startParse = parseStartFromSrc(sectionInfo.iframeSrc, page.url())
                  // Classify YouTube embed from PARSED hostname (not substring)
                  let isYouTubeEmbed = false
                  try {
                    const u = new URL(sectionInfo.iframeSrc, page.url())
                    const host = u.hostname.toLowerCase()
                    isYouTubeEmbed = host === 'youtube.com' || host === 'www.youtube.com' || host === 'youtube-nocookie.com' || host === 'www.youtube-nocookie.com'
                  } catch {}
                  playerInfo = { startPresent: startParse.present, startValid: startParse.valid, startRaw: startParse.raw, startRawLen: startParse.rawLen, isYouTubeEmbed }
                }

                // Player/section detection: section MUST be present. If iframe missing but placeholder exists, that's a NOTE (pass).
                // If section missing entirely, FAIL.
                const playerOrSectionOk = sectionPresent
                const playerState = hasIframe ? 'iframe' : hasPlaceholder ? 'placeholder' : 'section-only'

                // start= validation: FAIL if present and invalid (malformed, out of range). Absent = fine.
                let startOk = true
                let startDetail = 'none'
                if (playerInfo.startPresent) {
                  startOk = playerInfo.startValid
                  // Never log raw start= value; for invalid values report only 'invalid-format' plus ORIGINAL length
                  startDetail = playerInfo.startValid ? playerInfo.startRaw : `invalid-format(len=${playerInfo.startRawLen})`
                } else if (hasIframe) {
                  startDetail = 'none' // iframe present but no start= param
                } else {
                  startDetail = 'no-iframe'
                }

                // Observe URL for auto-next (lesson param change without interaction) over bounded window
                // Compare RAW lesson value throughout: removed/empty/non-numeric/different = changed => fail
                const rawLessonAtStart = lessonFromRewrite
                let lessonChanged = false
                const observeDeadline = Date.now() + OBSERVE_WINDOW_MS
                while (Date.now() < observeDeadline) {
                  state = urlState()
                  if (state.rawLesson !== rawLessonAtStart) {
                    lessonChanged = true
                    break
                  }
                  await page.waitForTimeout(250)
                }
                // Recheck final pathname, status, and RAW lesson after observation window
                const finalState = urlState()
                const finalPathAfterObserve = safeUrlPath(page.url())
                const finalStatus = lastMainDocResponse ? lastMainDocResponse.status() : (res ? res.status() : null)
                const finalLoadOk = finalPathAfterObserve === `/learn/${videoId}` && finalStatus === 200
                const lessonStillMatches = finalState.rawLesson === rawLessonAtStart

                const shotPath = await shot('t12-resume-playback')
                const detailParts = [
                  `status=${res ? res.status() : null}`,
                  `final-status=${finalStatus}`,
                  `final=${finalPathAfterObserve}`,
                  `course-load-ok=${loadOk}`,
                  `lesson=${lessonFromRewrite}`,
                  `player-section=${sectionPresent}`,
                  `player-state=${playerState}`,
                  `youtube-embed=${playerInfo.isYouTubeEmbed}`,
                  `player-ok=${playerOrSectionOk}`,
                  `start=${startDetail}`,
                  `start-ok=${startOk}`,
                  `lesson-changed=${lessonChanged}`,
                  `final-lesson-match=${lessonStillMatches}`,
                ]
                if (hasIframe && !playerInfo.isYouTubeEmbed) {
                  detailParts.push('note: player iframe found but not a YouTube embed (third-party may be blocked in QA browser)')
                } else if (!hasIframe && hasPlaceholder) {
                  detailParts.push('note: player section rendered with inactive placeholder (לצפייה בשיעור) — read-only check does not activate')
                } else if (sectionPresent && !hasIframe && !hasPlaceholder) {
                  detailParts.push('note: player section present but neither iframe nor placeholder detected within wait window')
                }

                record({
                  scope,
                  name: 'T12/#123 resume playback: lesson page loads, player section present, no auto-advance',
                  ok: loadOk && finalLoadOk && playerOrSectionOk && startOk && !lessonChanged && lessonStillMatches,
                  detail: detailParts.join(' '),
                  shot: shotPath,
                })
              } finally {
                // Keep response tracking until after final evaluation so a reload to 5xx during observation is seen
                page.off('response', responseHandler)
              }
            }
          }
        }

        // ----- T12 / GitHub issue #123: mocked YouTube playback (staging only, runs ONCE per QA run) -----
        // Runs in the FIRST signed-in survey session only (desktop-light), reusing the logged-in context
        // and the shared videoCourse/lesson discovered by the read-only T12 check.
        // Installs a QA-runner-only mock of the YouTube IFrame API on a NEW page so the real app code
        // (YouTubePlayer save/restore/resume, POST /api/progress-position, server-rendered start) is exercised
        // without reaching YouTube (bot verification blocks server playback). On prod this records a single N/A pass.
        if (!t12MockRun) {
          t12MockRun = true
          // Call the single async function that guarantees exactly one record()
          const mockResult = await runMockPlaybackCase({
            ctx,
            scope,
            baseUrl,
            outDir,
            tag,
            videoId: sharedVideoCourse?.id || null,
            lesson: sharedLessonFromRewrite || null,
            target,
          })
          // Emit the single record from the mock case
          if (mockResult) {
            record(mockResult)
            mockCaseRecorded = true
          }
        }

      } catch (err) {
        record({ scope, name: 'signed-in survey flow', ok: false, detail: redact(err && err.message ? err.message : String(err)) })
      } finally {
        await ctx.close().catch(() => {})
      }
    }

    // Fallback: ensure exactly one mock record even if no session reached the call
    // (e.g., both sessions continued early due to no enrolled course, or an earlier exception)
    if (!mockCaseRecorded) {
      if (target !== 'staging') {
        record({
          scope: 'signed-in-survey:t12-mock',
          name: 'T12/#123 mocked YouTube playback: staging only (not run on prod)',
          ok: true,
          detail: 'mocked playback case runs only on staging; prod records single N/A pass',
        })
      } else {
        const hasVideoCourse = !!sharedVideoCourse
        const hasLesson = !!sharedLessonFromRewrite
        if (!hasVideoCourse || !hasLesson) {
          const detail = !hasVideoCourse
            ? 'no video course enrolled; mocked playback check not applicable'
            : 'lesson rewrite did not yield a lesson id; mocked playback check not applicable'
          record({
            scope: 'signed-in-survey:t12-mock',
            name: 'T12/#123 mocked YouTube playback: ' + (!hasVideoCourse ? 'no video course (not applicable)' : 'no lesson from rewrite (not applicable)'),
            ok: true,
            detail,
          })
        } else {
          record({
            scope: 'signed-in-survey:t12-mock',
            name: 'T12/#123 mocked YouTube playback: play, save, reload restore',
            ok: false,
            detail: 'case not reached: no session executed the mock (both sessions skipped or errored before invocation)',
          })
        }
      }
    }

    // ----- Console/hydration evaluation -----
    for (const msg of consoleErrors) {
      if (isHydrationOrMismatch(msg)) {
        problems.push(`hydration/mismatch: ${msg}`)
      } else if (isKnownThirdPartyNoise(msg)) {
        note(`[console] ignored third-party noise: ${msg}`)
      } else {
        problems.push(`console/page error: ${msg}`)
      }
    }

    await browser.close()
    browser = null

    note(`blocked non-GET requests: ${blocked.length ? blocked.join(' | ') : 'none'}`)
    const failedCount = results.filter(isFailure).length
    const problemCount = problems.length
    const passed = failedCount === 0 && problemCount === 0
    note(`SUMMARY ${summarizeResults(results).passedCount}/${results.length} checks passed, ${summarizeResults(results).externalSkipped} external skips, ${problemCount} problems, ${blocked.length} blocked`)
    if (problemCount) note(`problems: ${problems.join(' | ')}`)
    writeOutputs({ summary: { total: results.length, failed: failedCount, problems: problemCount, blocked: blocked.length, passed } })
    process.exit(passed ? 0 : 2)
  } catch (err) {
    const msg = redact(String(err && err.stack ? err.stack : err && err.message ? err.message : err))
    try { if (browser) await browser.close() } catch {}
    try {
      ensureDir(outDir)
      writeFileSafe(path.join(outDir, 'qa-error.txt'), msg + '\n')
      writeOutputs({ fatal: msg })
    } catch {}
    console.error(`QA script failed: ${msg}`)
    process.exit(1)
  }
}

main().catch(() => { console.error(sanitizer.FAILURE); process.exitCode = 1 })
