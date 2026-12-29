const sanitizer = require('./log-sanitizer.cjs')
// CHI-9 step 1: isolated visual baseline capture. Staging/loopback, GET-only,
// no playback, no progress, no submit beyond the existing test-login form.
// Plain CommonJS; Playwright is supplied by post-deploy-qa.cjs. No new packages.
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const { PUBLIC_NAME_MARKERS, captureMaskedScreenshot } = require('./visual-baseline-masking.cjs')

const {withAdminSession} = require('./runner-session.cjs')
const { loadAdminCredentials, loginAdmin, inspectOverviewInPage } = require('./visual-baseline-admin.cjs')

const MODE = 'visual-baseline'
const SCHEMA_VERSION = 1
// Privacy-safe capture identity binding: an explicit expected learner id and a
// boolean derived from actual successful learner login diagnostics. No email,
// name, token or cookie value is ever stored in the binding.
const CAPTURE_IDENTITY_SCHEMA = 1
const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const STORAGE_KEY = 'tdspace-preview-theme'
const COOKIE_NAME = 'tdspace-theme'
const OUTPUT_DIRNAME = 'baseline'
const LOGIN_POSTS = new Set(['/auth/test-login', '/login/test', '/api/users/login'])
const FORBIDDEN_IDS = ['17530', '17532']
// Exact public business support mailbox declared in
// app/(learner)/_components/auth-notices.ts (helpEmail). It is a static product
// contact rendered by AuthHelpLine, never a learner identity. Only this exact
// address may appear in a capture besides the supplied synthetic test identity.
const SUPPORT_EMAIL = 'the.digital.reality.space@gmail.com'
// Exact synthetic identity seeded by staging/bootstrap.ts; no substring or wildcard match.
const DEMO_DISPLAY_NAMES = new Set(['Demo learner'])
const MAX_REDIRECTS = 5
const REWRITE_TIMEOUT_MS = 12000

const VIEWPORTS = [
  { width: 390, height: 844, isMobile: true, hasTouch: true },
  { width: 1280, height: 800, isMobile: false, hasTouch: false },
]
const THEMES = ['light', 'dark']

// Every page.tsx route is either in this matrix or listed in EXCLUDED_ROUTES.
// Reasons mirror the source: proxy.ts, learnerSession(), requirePrivatePreview(),
// screening-access, learner-data discovery and the T12/card video algorithm.
const PAGE_SPECS = [
  {
    pageKey: 'signed-out-home', auth: 'signed-out', routeTemplate: '/',
    reason: 'Signed-out root: source redirects to /login (or /learn -> /login), or renders the marketing fallback; capture the actual screen.',
    expectedPaths: ['/login', '/auth', '/', '/courses/masa-banishima'],
    alternateGap: 'signed-out-auth-or-marketing-fallback',
  },
  {
    pageKey: 'signed-out-login', auth: 'signed-out', routeTemplate: '/login',
    reason: 'Real login form screen (the only form used for the test login).',
    expectedPaths: ['/login'],
  },
  {
    pageKey: 'signed-out-landing', auth: 'signed-out', routeTemplate: '/courses/masa-banishima',
    reason: 'Public marketing landing, GET render.',
    expectedPaths: ['/courses/masa-banishima'],
  },
  {
    pageKey: 'signed-out-consent', auth: 'signed-out', routeTemplate: '/courses/masa-banishima/consent',
    reason: 'Consent GET render only; no fill, no submit. proxy.ts may 303 to screening when registration/screening gates are on.',
    expectedPaths: ['/courses/masa-banishima/consent', '/courses/masa-banishima/screening'],
    alternateGap: 'conditional-screening-redirect',
  },


  {
    pageKey: 'signed-out-screening', auth: 'signed-out', routeTemplate: '/courses/masa-banishima/screening',
    reason: 'Central safe screening GET render; source redirects to the landing page when screening is disabled.',
    expectedPaths: ['/courses/masa-banishima/screening', '/courses/masa-banishima'],
    alternateGap: 'conditional-landing-redirect',
  },
  {
    pageKey: 'signed-in-learn', auth: 'signed-in', routeTemplate: '/learn',
    reason: 'Signed-in course library; also the discovery source for the enrolled video course.',
    expectedPaths: ['/learn'],
  },
  {
    pageKey: 'signed-in-video-course', auth: 'signed-in', routeTemplate: '/learn/{id}',
    reason: 'Video course page discovered by the T12/card algorithm; GET only, no play/resume click.',
    expectedPaths: ['/learn/{id}', '/learn/{id}?lesson={id}'],
    alternateGap: 'video-hydration-lesson-rewrite',
    requiresVideoDiscovery: true,
  },
  {
    pageKey: 'signed-in-video-lesson', auth: 'signed-in', routeTemplate: '/learn/{id}?lesson={id}',
    reason: 'Discovered video lesson from the course-page hydration rewrite (?lesson=<digits>); GET only.',
    // A lesson capture must actually contain the resolved lesson: the course-only
    // URL is covered by the separate video-course capture and is not accepted here.
    expectedPaths: ['/learn/{id}?lesson={id}'],
    requiresLessonDiscovery: true,
  },
  {
    pageKey: 'signed-in-account', auth: 'signed-in', routeTemplate: '/account',
    reason: 'Read-only account screen; displayed names are masked before screenshot persistence.',
    expectedPaths: ['/account'],
  },
  {
    pageKey: 'signed-in-purchase-thanks', auth: 'signed-in', routeTemplate: '/purchase/thanks',
    reason: 'Pure render thank-you screen; no payment or purchase action.',
    expectedPaths: ['/purchase/thanks'],
  },
  {
    pageKey: 'signed-in-admin-access', auth: 'signed-in', routeTemplate: '/admin',
    reason: 'Start at /admin and capture its actual denial/login outcome; no admin credentials and no role changes.',
    expectedPaths: ['/admin', '/admin/login', '/admin/unauthorized'],
    isAdmin: true,
  },

  {
    pageKey: 'admin-dashboard', auth: 'admin', routeTemplate: '/admin',
    reason: 'Read-only dashboard with the separate staging QA admin; credentials and identity stay in memory.',
    expectedPaths: ['/admin'], requiresAdminDashboard: true,
  },
]

const EXCLUDED_ROUTES = [
  { routeTemplate: '/courses/dmama-haya', reason: 'Synthetic public fixture requires local development, explicit local flag and loopback host; intentionally unavailable on hosted staging.' },
  { routeTemplate: '/learn/preview', reason: 'requirePrivatePreview is pinned to the older tdspace demo service/host; current staging is outside that gate (signed-out and signed-in).' },
  { routeTemplate: '/learn/preview/dmama-haya', reason: 'requirePrivatePreview is pinned to the older tdspace demo service/host; current staging is outside that gate.' },
  { routeTemplate: '/login/test', reason: 'Duplicate test-login entry; baseline logs in only through the real /login form.' },
  { routeTemplate: '/courses/masa-banishima/screening/stop', reason: 'Conditional post-screening result/redirect; not a baseline GET screen.' },
  { routeTemplate: '/courses/masa-banishima/welcome', reason: 'Post-registration duplicate screen; no registration in this baseline.' },
  { routeTemplate: '/courses/[slug]/interest', reason: 'Dynamic course-specific form with a POST submit path; outside a read-only baseline.' },
  { routeTemplate: '/learn/[courseId]/survey', reason: 'Date-gated form and survey submit path; no survey writes in this baseline.' },
  { routeTemplate: '/learn/[courseId]/[lessonId]', reason: 'Generic text lesson page needs a discovered lesson id and exposes protected media; baseline covers the discovered video lesson query only.' },
  { routeTemplate: '/learn/preview/dmama-haya?step=lesson', reason: 'Alternate synthetic preview step shares the excluded overview requirePrivatePreview service/host gate.' },
]

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FULL_SHA_RE = /^[0-9a-f]{40}$/i

// ---------------------------------------------------------------------------
// Pure helpers (also imported by tests/visual-baseline.test.mjs)
// ---------------------------------------------------------------------------

function isLoopbackOrigin(origin) {
  if (!isAllowedOrigin(origin)) return false
  try {
    const u = new URL(String(origin))
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1' || u.hostname === '[::1]')
  } catch {
    return false
  }
}

/** Exact staging HTTPS origin or HTTP loopback origin; no credentials, path, query or hash. */
function isAllowedOrigin(raw) {
  let u
  try { u = new URL(String(raw == null ? '' : raw).trim()) } catch { return false }
  if (u.username || u.password || u.search || u.hash) return false
  if (u.href !== u.origin + '/') return false
  if (u.origin === STAGING_ORIGIN) return true
  return isLoopbackUrl(u)
}

function isLoopbackUrl(u) {
  if (u.protocol !== 'http:') return false
  return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1' || u.hostname === '[::1]'
}

function requiresStagingTarget(target) {
  return String(target == null ? '' : target).trim().toLowerCase() === 'staging'
}

/** A known staging commit must be the full 40-hex SHA supplied by the orchestrator. */
function isFullCommitSha(value) {
  return FULL_SHA_RE.test(String(value == null ? '' : value).trim())
}

/**
 * Exact staging origin requires an externally supplied full SHA. Loopback may
 * remain unknown. The module never queries Render, health endpoints or secrets.
 */
function commitShaRequiredForOrigin(origin) {
  if (!isAllowedOrigin(origin)) return false
  return !isLoopbackOrigin(origin)
}

function checkRequest({ target, baseUrl }) {
  if (!requiresStagingTarget(target)) return { ok: false, reason: 'target-must-be-staging' }
  if (!isAllowedOrigin(baseUrl)) return { ok: false, reason: 'base-url-origin-not-allowed' }
  let u
  try { u = new URL(String(baseUrl)) } catch { return { ok: false, reason: 'base-url-origin-not-allowed' } }
  return { ok: true, origin: u.origin }
}

/**
 * Decode every path segment exactly once. Ambiguous input is refused (null):
 * malformed escapes, raw or encoded slash/backslash, an escape introduced by
 * decoding (nested escaping), path-like delimiters and control characters.
 * This keeps encoded forbidden course ids from being smuggled past either the
 * policy check or metadata redaction.
 */
function canonicalizePathname(raw) {
  const text = String(raw == null ? '' : raw)
  if (!text.startsWith('/') || /[\\\u0000-\u001f\u007f]/.test(text)) return null
  const decoded = []
  for (const segment of text.split('/')) {
    if (segment === '') { decoded.push(''); continue }
    let value
    try { value = decodeURIComponent(segment) } catch { return null }
    if (/[/\\%?#\u0000-\u001f\u007f]/.test(value)) return null
    decoded.push(value)
  }
  return decoded.join('/')
}

function isForbiddenLessonPath(pathname) {
  const p = canonicalizePathname(pathname)
  // Fail safe: an ambiguous path is never treated as an allowed course path.
  if (p === null) return true
  return FORBIDDEN_IDS.some(id => p === `/learn/${id}` || p.startsWith(`/learn/${id}/`))
}

/** Parse every Set-Cookie value from one login response header, without inspecting any value. */
function parseSetCookies(raw) {
  const parts = Array.isArray(raw)
    ? raw.flatMap((item) => String(item == null ? '' : item).split(/,\s*(?=[^=;,]+\s*=)/))
    : String(raw == null ? '' : raw).split(/,\s*(?=[^=;,]+\s*=)/)
  const out = []
  for (const part of parts) {
    const text = String(part).trim()
    const first = text.indexOf('=')
    if (first < 1) continue
    const name = text.slice(0, first).trim()
    const value = text.slice(first + 1).split(';')[0].trim()
    if (!name || !value) continue
    const attributes = {}
    for (const attribute of text.slice(first + 1).split(';').slice(1)) {
      const split = attribute.indexOf('=')
      const key = String(split < 0 ? attribute : attribute.slice(0, split)).trim().toLowerCase()
      const val = split < 0 ? '' : attribute.slice(split + 1).trim()
      if (key && !(key in attributes)) attributes[key] = val
    }
    const sameSite = String(attributes.samesite || '').toLowerCase()
    out.push({
      name,
      value,
      httpOnly: Object.prototype.hasOwnProperty.call(attributes, 'httponly'),
      secure: Object.prototype.hasOwnProperty.call(attributes, 'secure'),
      sameSite: ['strict', 'lax', 'none'].includes(sameSite)
        ? sameSite[0].toUpperCase() + sameSite.slice(1)
        : 'Lax',
    })
  }
  return out
}

/** Path-only manifest URL: segments canonicalized once, ids redacted, lesson redacted, other queries and hash stripped. */
function redactRouteIds(raw) {
  const text = String(raw == null ? '' : raw)
  if (!text) return '[redacted]'
  let u
  try { u = new URL(text, 'http://baseline.invalid') } catch { return '[redacted]' }
  const canonical = canonicalizePathname(u.pathname)
  if (canonical === null) return '[redacted]'
  // Decoding once also restores the literal {id} templates that URL parsing
  // percent-encodes, so requested paths match the redacted final path.
  const pathname = canonical.replace(/\/(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=\/|$)/gi, '/{id}')
  const query = u.searchParams.has('lesson') ? '?lesson={id}' : ''
  return pathname + query
}

/**
 * Single classification point for browser requests and manually followed URLs.
 * Returns null when the request is allowed, otherwise a short stable reason.
 * Write methods are never allowed here except the exact same-origin login paths.
 */
/**
 * Validate the REAL resolved route identities in memory, before any redaction.
 * Templates stay templates in the manifest, but a wrong course/lesson or a
 * lesson page without its lesson is a typed failing reason here.
 */
function validateResolvedRoute({ finalUrl, expectedPaths, resolvedCourseId = null, resolvedLessonId = null, baseOrigin = null }) {
  const parse = (raw) => {
    let u
    try { u = new URL(String(raw == null ? '' : raw), 'http://baseline.invalid') } catch { return null }
    const pathname = canonicalizePathname(u.pathname)
    if (pathname === null) return null
    return {
      pathname,
      origin: u.origin === 'http://baseline.invalid' ? null : u.origin,
      hasLesson: u.searchParams.has('lesson'),
      lesson: u.searchParams.get('lesson'),
    }
  }
  const actual = parse(finalUrl)
  const reasons = []
  if (!actual) return { ok: false, reasons: ['wrong-route'] }
  if (baseOrigin && actual.origin && actual.origin !== String(baseOrigin)) reasons.push('off-origin-final')
  const expected = (Array.isArray(expectedPaths) ? expectedPaths : [])
    .map(parse)
    .filter(Boolean)
  if (!expected.length) reasons.push('wrong-route')
  const candidates = []
  for (const shape of expected) {
    const templatedCourse = shape.pathname === '/learn/{id}'
    if (templatedCourse) {
      const found = actual.pathname.match(/^\/learn\/(\d+)$/)
      if (!found) continue
      if (shape.hasLesson && !(actual.hasLesson && /^\d+$/.test(String(actual.lesson)))) continue
      if (!shape.hasLesson && actual.hasLesson && !/^\d+$/.test(String(actual.lesson))) continue
      candidates.push({ shape, courseId: found[1], lessonId: shape.hasLesson ? String(actual.lesson) : null })
    } else {
      if (actual.pathname !== shape.pathname) continue
      if (actual.hasLesson !== shape.hasLesson) continue
      if (shape.hasLesson && !/^\d+$/.test(String(actual.lesson))) continue
      candidates.push({ shape, courseId: null, lessonId: shape.hasLesson ? String(actual.lesson) : null })
    }
  }
  const match = candidates.find((candidate) => candidate.shape.hasLesson && actual.hasLesson) || candidates[0]
  if (!match) {
    reasons.push('wrong-route')
    if (expected.some((shape) => shape.hasLesson) && !actual.hasLesson) reasons.push('lesson-missing')
    return { ok: false, reasons: [...new Set(reasons)] }
  }
  if (match.courseId) {
    if (isForbiddenLessonPath(`/learn/${match.courseId}`)) reasons.push('forbidden-course')
    if (resolvedCourseId != null && match.courseId !== String(resolvedCourseId)) reasons.push('wrong-course')
  }
  if (match.shape.hasLesson && resolvedLessonId != null && match.lessonId !== String(resolvedLessonId)) {
    reasons.push('wrong-lesson')
  }
  return { ok: reasons.length === 0, reasons }
}

function classifyRequest({ url, method, baseOrigin, allowedPosts = LOGIN_POSTS, scope = '' }) {
  let parsed
  try { parsed = new URL(String(url == null ? '' : url)) } catch { return 'invalid-url' }
  if (parsed.username || parsed.password) return 'credentials'
  if (parsed.origin !== baseOrigin) return 'off-origin'
  const canonical = canonicalizePathname(parsed.pathname)
  if (canonical === null) return 'ambiguous-path'
  if (isForbiddenLessonPath(canonical)) return 'forbidden-course'
  const verb = String(method == null ? 'GET' : method).toUpperCase()
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return null
  // Only isolated admin capture contexts may authenticate the QA admin.
  if (verb === 'POST' && canonical === '/admin/api/users/login') {
    return scope.startsWith('visual-baseline:admin:') && isAllowedOrigin(baseOrigin) ? null : 'write-method'
  }
  if (verb === 'POST' && allowedPosts instanceof Set && allowedPosts.has(canonical)) return null
  return 'write-method'
}

/** Validates one redirect destination without following it; never returns body text. */
function validateRedirectTarget({ location, fromUrl, baseOrigin }) {
  if (location == null || String(location).trim() === '') return { ok: false, reason: 'redirect-without-location' }
  let target
  try { target = new URL(String(location), fromUrl) } catch { return { ok: false, reason: 'invalid-redirect-url' } }
  const reason = classifyRequest({ url: target.href, method: 'GET', baseOrigin })
  if (reason) return { ok: false, reason: `redirect-${reason}` }
  return { ok: true, url: target.href }
}

/**
 * Read-only GET resolution of a same-origin chain. Every destination is validated
 * before it is requested; automatic redirects are always disabled (maxRedirects:0).
 * No write method is ever issued by this helper.
 */
async function requestWithSafeRedirects(requestContext, rawUrl, baseOrigin, { timeout = 20000, maxRedirects = MAX_REDIRECTS } = {}) {
  const initial = classifyRequest({ url: rawUrl, method: 'GET', baseOrigin })
  if (initial) return { ok: false, reason: initial }
  let current = String(rawUrl)
  for (let hop = 0; hop <= maxRedirects; hop++) {
    // Validate before every GET (includes each redirect hop target).
    const hopReason = classifyRequest({ url: current, method: 'GET', baseOrigin })
    if (hopReason) return { ok: false, reason: hopReason }
    let response
    try {
      response = await withAdminSession(requestContext, () => requestContext.get(current, {
        timeout,
        maxRedirects: 0,
        headers: { Origin: String(baseOrigin) },
      }))
    } catch {
      return { ok: false, reason: 'request-failed' }
    }
    const status = Number(response && typeof response.status === 'function' ? response.status() : 0) || 0
    if (status >= 300 && status < 400) {
      const headers = response && typeof response.headers === 'function' ? (response.headers() || {}) : {}
      const validated = validateRedirectTarget({ location: headers.location || headers.Location, fromUrl: current, baseOrigin })
      if (!validated.ok) return { ok: false, reason: validated.reason, status }
      if (hop === maxRedirects) return { ok: false, reason: 'redirect-chain-too-long', status }
      current = validated.url
      continue
    }
    return { ok: true, url: current, response, status, redirects: hop }
  }
  return { ok: false, reason: 'redirect-chain-too-long' }
}

/** Stable, typed error causes: no raw messages, but reference/timeout stay diagnosable. */
function safeCaptureErrorReason(err) {
  const codes = new Set([
    'navigation-refused', 'redirect-chain-too-long', 'unresolved-template',
    'unresolved-login-form', 'login-post-rejected', 'session-cookie-missing',
    'authenticated-page-missing', 'authenticated-final-path',
    'identity-missing', 'identity-mismatch', 'identity-role', 'identity-email', 'identity-id',
    'identity-unverified', 'readiness-timeout',
  ])
  if (err && typeof err === 'object') {
    const code = String(err.code || '')
    if (codes.has(code)) return `capture-error:${code}`
    if (code === 'login-setup' || code.startsWith('login-setup:')) return 'capture-error:login-setup'
    if (code === 'context-init') return 'capture-error:context-init'
    const name = String(err.name || '')
    if (name === 'TimeoutError' || /timeout/i.test(name)) return 'capture-error:timeout'
    if (name === 'ReferenceError') return 'capture-error:reference'
    if (name === 'TypeError') return 'capture-error:type'
    if (name === 'Error') return 'capture-error:generic'
  }
  return 'capture-error:generic'
}

function sanitizeTitle(value, expectedEmail) {
  const allowed = String(expectedEmail == null ? '' : expectedEmail).trim().toLowerCase()
  const text = String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  return text.replace(EMAIL_RE, (match) => match.toLowerCase() === allowed ? match : '[email]').slice(0, 200)
}

function screenFromPath(pathname) {
  const p = String(pathname == null ? '' : pathname)
  if (p === '/login' || p.startsWith('/login/') || p === '/auth' || p.startsWith('/auth/')) return 'login'
  if (p.startsWith('/admin')) return 'admin-access'
  if (p === '/courses/masa-banishima/screening') return 'screening'
  if (p === '/courses/masa-banishima') return 'landing'
  if (p === '/learn/preview' || p.startsWith('/learn/preview/')) return 'preview'
  if (p.startsWith('/learn')) return 'learner'
  return 'page'
}

function luminanceDirection(lightLuminance, darkLuminance) {
  const a = Number(lightLuminance)
  const b = Number(darkLuminance)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 'invalid'
  if (a > b) return 'light-gt-dark'
  if (b > a) return 'dark-gt-light'
  return 'equal'
}

function parseCssRgb(value) {
  const text = String(value == null ? '' : value).trim()
  const match = text.match(/^rgba?\(([^)]+)\)$/i)
  if (!match) return null
  const parts = match[1].split(/[\s,/]+/).filter(Boolean)
  if (parts.length < 3) return null
  const channel = (raw) => {
    if (raw.endsWith('%')) return Math.max(0, Math.min(255, Number.parseFloat(raw) * 2.55))
    return Math.max(0, Math.min(255, Number(raw)))
  }
  const rgb = { r: channel(parts[0]), g: channel(parts[1]), b: channel(parts[2]), a: 1 }
  if (parts.length > 3) {
    const alpha = Number.parseFloat(parts[3])
    if (!Number.isFinite(alpha)) return null
    rgb.a = Math.max(0, Math.min(1, alpha))
  }
  if (![rgb.r, rgb.g, rgb.b].every(Number.isFinite)) return null
  return rgb
}

function compositeRgb(foreground, background) {
  const a = foreground.a
  return {
    r: foreground.r * a + background.r * (1 - a),
    g: foreground.g * a + background.g * (1 - a),
    b: foreground.b * a + background.b * (1 - a),
    a: 1,
  }
}

function relativeLuminance(color) {
  if (!color) return null
  const channel = (raw) => {
    const v = Math.max(0, Math.min(1, raw / 255))
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
}

/** backgroundChain is ordered from the body outward; compositing runs from the root back down. */
function effectiveBackgroundLuminance(backgroundChain) {
  const parsed = (Array.isArray(backgroundChain) ? backgroundChain : [])
    .map(parseCssRgb)
    .filter(Boolean)
  if (!parsed.length) return null
  let base = { r: 255, g: 255, b: 255, a: 1 }
  for (let i = parsed.length - 1; i >= 0; i--) base = compositeRgb(parsed[i], base)
  return relativeLuminance(base)
}

function buildMatrix() {
  const out = []
  for (const spec of PAGE_SPECS) {
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        out.push({
          pageKey: spec.pageKey,
          auth: spec.auth,
          reason: spec.reason,
          routeTemplate: spec.routeTemplate,
          expectedPaths: [...spec.expectedPaths],
          alternateGap: spec.alternateGap || null,
          optionalUnavailable: spec.optionalUnavailable === true,
          requiresVideoDiscovery: spec.requiresVideoDiscovery === true,
          requiresLessonDiscovery: spec.requiresLessonDiscovery === true,
          isAdmin: spec.isAdmin === true,
          requiresAdminDashboard: spec.requiresAdminDashboard === true,
          width: vp.width,
          height: vp.height,
          isMobile: vp.isMobile,
          hasTouch: vp.hasTouch,
          theme,
        })
      }
    }
  }
  return out
}

function buildManifest({
  timestamp = new Date().toISOString(),
  stagingCommitSha = null,
  commitShaSource = 'unavailable',
  commitShaRequired = false,
  commitShaOk = false,
  screenshotKind = 'fullPage',
  captures = [],
  gaps = [],
  guard = null,
  captureIdentity = null,
} = {}) {
  const copy = (value) => value == null ? null : JSON.parse(JSON.stringify(value))
  return {
    schemaVersion: SCHEMA_VERSION,
    timestamp: String(timestamp),
    stagingCommitSha: stagingCommitSha == null ? null : String(stagingCommitSha),
    commitShaSource: String(commitShaSource),
    commitShaRequired: commitShaRequired === true,
    commitShaOk: commitShaOk === true,
    screenshotKind: String(screenshotKind),
    captureIdentity: captureIdentity == null ? null : copy(captureIdentity),
    pages: buildMatrix(),
    gaps: Array.isArray(gaps) ? gaps.map(copy) : [],
    exclusions: EXCLUDED_ROUTES.map((entry) => ({ routeTemplate: entry.routeTemplate, reason: entry.reason })),
    guard: {
      ownBlocked: Number(guard && guard.ownBlocked) || 0,
      redirectsRefused: Number(guard && guard.redirectsRefused) || 0,
      loginPosts: Number(guard && guard.loginPosts) || 0,
      sharedCounter: 'blocked',
      sharedValueInRunner: null,
    },
    captures: Array.isArray(captures) ? captures.map(copy) : [],
  }
}

/** Attach the known SHA and its source to every capture as well as the manifest root. */
function withCommitInfo(captures, commit = {}) {
  return (Array.isArray(captures) ? captures : []).map((capture) => ({
    ...capture,
    stagingCommitSha: commit.sha == null ? null : String(commit.sha),
    commitShaSource: String(commit.source || 'unavailable'),
  }))
}

/** Per-capture own-guard counts; the shared runner's blocked[] counter is never touched. */
function attachGuardCounts(captures, countsByOwner = {}, ownerByCapture = {}) {
  return (Array.isArray(captures) ? captures : []).map((capture) => {
    const key = `${capture.pageKey}|${capture.width}|${capture.requestedTheme}`
    const owner = ownerByCapture[key] == null ? 'none' : String(ownerByCapture[key])
    const count = countsByOwner[owner] == null ? 0 : Number(countsByOwner[owner]) || 0
    return { ...capture, guardOwner: owner, guardBlocked: count }
  })
}

/**
 * Single capture rule evaluation: route/status, theme, overflow, PNG pixels,
 * luminance ordering and the admin screen. Pure so it can be negative-tested.
 */
function evaluateCapture({
  status,
  finalPath,
  requestedPath,
  expectedPaths,
  appliedTheme,
  requestedTheme,
  storedTheme,
  cookieTheme,
  horizontalOverflow,
  png,
  luminanceDirectionValue,
  adminScreen,
  optionalUnavailable,
  alternateGap,
  requiresAdminDashboard = false,
}) {
  const reasons = []
  const expected = Array.isArray(expectedPaths) ? expectedPaths : []
  if (status >= 500) reasons.push('5xx')
  else if (!(status >= 200 && status < 400) && !(adminScreen !== undefined && (status === 401 || status === 403))) {
    reasons.push('unexpected-status')
  }
  if (!expected.includes(finalPath)) reasons.push('wrong-route')
  let gap = null
  if (expected.includes(finalPath) && finalPath !== requestedPath) {
    const screen = screenFromPath(finalPath)
    gap = `${alternateGap || 'documented-alternate-route'}: actual-screen=${screen}`
  }
  if (optionalUnavailable && status === 404 && finalPath === requestedPath) {
    reasons.push('unavailable-page')
    gap = `unavailable-page: actual-screen=${screenFromPath(finalPath)}`
  }
  if (appliedTheme !== requestedTheme) reasons.push('applied-theme-mismatch')
  if (storedTheme !== requestedTheme || cookieTheme !== requestedTheme) reasons.push('persisted-theme-mismatch')
  if (horizontalOverflow) reasons.push('horizontal-overflow')
  if (!png || png.ok !== true || png.nonBlank !== true) reasons.push('png-not-nonblank')
  if (luminanceDirectionValue !== 'light-gt-dark') {
    reasons.push(luminanceDirectionValue === null || luminanceDirectionValue === undefined ? 'missing-pair' : 'luminance-direction')
  }
  // A documented 401/403 IS the admin denial; a 200/302-rendered admin page must
  // still show the actual access-denied/login screen.
  if (adminScreen !== undefined && !requiresAdminDashboard) {
    const denialStatus = status === 401 || status === 403
    if (!denialStatus && adminScreen !== 'access-denied' && adminScreen !== 'login') reasons.push('admin-screen-unknown')
  }
  if (requiresAdminDashboard && (!(status >= 200 && status < 300) || adminScreen !== 'dashboard' || finalPath !== '/admin')) {
    reasons.push('admin-dashboard-not-authenticated')
  }
  return { ok: reasons.length === 0, reasons, gap }
}

// ---------------------------------------------------------------------------
// PNG decode: real pixels via node:zlib, no packages and no byte-size shortcut.
// Supports 8-bit RGB/RGBA/gray/gray+alpha, non-interlaced, filters 0..4.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

function inspectPng(buffer, { includeRgba = false } = {}) {
  const fail = (reason) => ({ ok: false, nonBlank: false, width: 0, height: 0, colorType: null, bitDepth: null, distinctColors: 0, sampleCount: 0, reason })
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || [])
  if (data.length < 33 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) return fail('bad-signature')
  let pos = 8
  let header = null
  const idat = []
  let sawEnd = false
  while (pos + 12 <= data.length) {
    const length = data.readUInt32BE(pos)
    if (!Number.isFinite(length) || pos + 12 + length > data.length) return fail('bad-chunk-length')
    const type = data.toString('ascii', pos + 4, pos + 8)
    const chunk = data.subarray(pos + 8, pos + 8 + length)
    const expectedCrc = data.readUInt32BE(pos + 8 + length)
    if (crc32(data.subarray(pos + 4, pos + 8 + length)) !== expectedCrc) return fail(`bad-crc:${type}`)
    if (type === 'IHDR') {
      if (length !== 13) return fail('bad-ihdr')
      header = {
        width: chunk.readUInt32BE(0),
        height: chunk.readUInt32BE(4),
        bitDepth: chunk[8],
        colorType: chunk[9],
        compression: chunk[10],
        filterMethod: chunk[11],
        interlace: chunk[12],
      }
    } else if (type === 'IDAT') {
      idat.push(chunk)
    } else if (type === 'IEND') {
      sawEnd = true
      break
    }
    pos += 12 + length
  }
  if (!header || !sawEnd || !idat.length) return fail('incomplete-png')
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[header.colorType]
  if (!channels) return fail('unsupported-color-type')
  if (header.bitDepth !== 8) return fail('unsupported-bit-depth')
  if (header.compression !== 0 || header.filterMethod !== 0 || header.interlace !== 0) return fail('unsupported-png-mode')
  if (!header.width || !header.height || header.width * header.height > 100000000) return fail('invalid-dimensions')
  let inflated
  try { inflated = zlib.inflateSync(Buffer.concat(idat)) } catch { return fail('inflate-failed') }
  const stride = header.width * channels
  if (inflated.length < header.height * (stride + 1)) return fail('short-pixel-data')
  const rowStep = Math.max(1, Math.floor(header.height / 64))
  const colStep = Math.max(1, Math.floor(header.width / 64))
  const rgba = includeRgba ? Buffer.alloc(header.width * header.height * 4) : null
  const colors = new Set()
  let sampleCount = 0
  let previous = Buffer.alloc(stride)
  let current = Buffer.alloc(stride)
  let offset = 0
  for (let y = 0; y < header.height; y++) {
    const filter = inflated[offset++]
    for (let i = 0; i < stride; i++) current[i] = inflated[offset + i]
    offset += stride
    if (filter > 4) return fail('bad-filter')
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? current[i - channels] : 0
      const above = previous[i]
      const upperLeft = i >= channels ? previous[i - channels] : 0
      let value = current[i]
      if (filter === 1) value = value + left
      else if (filter === 2) value = value + above
      else if (filter === 3) value = value + ((left + above) >> 1)
      else if (filter === 4) value = value + paeth(left, above, upperLeft)
      current[i] = value & 0xff
    }
    if (rgba) {
      for (let x = 0; x < header.width; x++) {
        const at = x * channels, out = (y * header.width + x) * 4
        const gray = channels <= 2
        rgba[out] = current[at]
        rgba[out + 1] = gray ? current[at] : current[at + 1]
        rgba[out + 2] = gray ? current[at] : current[at + 2]
        rgba[out + 3] = channels === 2 ? current[at + 1] : channels === 4 ? current[at + 3] : 255
      }
    }
    if (y % rowStep === 0) {
      for (let x = 0; x < header.width; x += colStep) {
        const at = x * channels
        let key
        if (channels === 1) {
          // Grayscale (colorType 0): single channel.
          key = `g:${current[at]}`
        } else if (channels === 2) {
          // Grayscale + alpha (colorType 4): gray, alpha.
          const g = current[at]
          const a = current[at + 1]
          key = a === 0 ? 'ga:0,0' : `ga:${g},${a}`
        } else if (channels === 3) {
          // RGB (colorType 2): preserve correct RGB path.
          key = `rgb:${current[at]},${current[at + 1]},${current[at + 2]}`
        } else {
          // RGBA (colorType 6): preserve correct RGBA path.
          const r = current[at]
          const g = current[at + 1]
          const b = current[at + 2]
          const a = current[at + 3]
          // Fully transparent pixels are visually blank regardless of stored RGB.
          key = a === 0 ? 'rgba:0,0,0,0' : `rgba:${r},${g},${b},${a}`
        }
        colors.add(key)
        sampleCount++
      }
    }
    const swap = previous
    previous = current
    current = swap
  }
  return {
    ok: true,
    ...(rgba ? { rgba } : {}),
    nonBlank: colors.size >= 2 && sampleCount > 0,
    width: header.width,
    height: header.height,
    colorType: header.colorType,
    bitDepth: header.bitDepth,
    distinctColors: colors.size,
    sampleCount,
    reason: colors.size >= 2 ? '' : 'single-colour-or-transparent',
  }
}

// Reuse the validated PNG parser and unfiltering path for exact gate comparison.
function decodePngRgba(buffer) {
  return inspectPng(buffer, { includeRgba: true })
}

/** Test-only encoder for synthetic PNG fixtures; no dependency and no browser. */
function encodePngForTest({ width = 2, height = 2, colorType = 2, colorAt, filterType = 0 } = {}) {
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType]
  if (!channels) throw new Error(`unsupported colorType ${colorType}`)
  const raw = Buffer.alloc(height * (width * channels + 1))
  let offset = 0
  let previous = Buffer.alloc(width * channels)
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width * channels)
    for (let x = 0; x < width; x++) {
      const color = typeof colorAt === 'function' ? colorAt(x, y) : [255, 255, 255, 255]
      for (let c = 0; c < channels; c++) row[x * channels + c] = Math.max(0, Math.min(255, Number(color[c]) || 0))
    }
    raw[offset++] = filterType & 0xff
    for (let i = 0; i < row.length; i++) {
      const left = i >= channels ? row[i - channels] : 0
      const above = previous[i]
      const upperLeft = i >= channels ? previous[i - channels] : 0
      let predictor = 0
      if (filterType === 1) predictor = left
      else if (filterType === 2) predictor = above
      else if (filterType === 3) predictor = (left + above) >> 1
      else if (filterType === 4) predictor = paeth(left, above, upperLeft)
      raw[offset++] = (row[i] - predictor) & 0xff
    }
    previous = row
  }
  const chunk = (type, body) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length, 0)
    head.write(type, 4, 'ascii')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
    return Buffer.concat([head, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

// ---------------------------------------------------------------------------
// Runtime helpers
// ---------------------------------------------------------------------------

function screenshotKindForEnv(env = process.env) {
  return env && String(env.BASELINE_VIEWPORT_ONLY) === '1' ? 'viewport' : 'fullPage'
}

/**
 * The orchestrator obtains the staging SHA via Render and passes the full 40-hex
 * value as STAGING_COMMIT_SHA. This module neither queries Render nor reads
 * secrets, and no health fallback: a supplied value must be a complete SHA.
 */
function readStagingCommitSha(ctx, baseUrl, baseOrigin, env = process.env) {
  const required = commitShaRequiredForOrigin(baseOrigin || (() => {
    try { return new URL(String(baseUrl)).origin } catch { return null }
  })())
  const raw = String((env && env.STAGING_COMMIT_SHA) || '').trim()
  if (!raw) {
    return {
      sha: null,
      source: required ? 'missing-required' : 'local-unknown',
      required,
      ok: !required,
    }
  }
  if (!isFullCommitSha(raw)) return { sha: null, source: 'invalid', required, ok: false }
  return { sha: raw.toLowerCase(), source: 'env', required, ok: true }
}

/** Resolve the chain first, then navigate only to the approved same-origin URL. */
async function navigateSafely(page, requestContext, rawUrl, baseOrigin, scope, note, timeout = 90000) {
  const resolved = await requestWithSafeRedirects(requestContext, rawUrl, baseOrigin, { timeout })
  if (!resolved.ok) {
    note(`[${scope}] navigation refused ${resolved.reason} ${redactRouteIds(rawUrl)}`)
    const err = new Error('navigation refused')
    err.code = 'navigation-refused'
    throw err
  }
  return page.goto(resolved.url, { waitUntil: 'load', timeout })
}

/** Own guard counters. The shared runner's blocked[] is never written by this module. */
function createGuardState() {
  return {
    blocked: 0,
    redirectsRefused: 0,
    loginPosts: 0,
    loginStatus: null,
    sessionCookiePresent: false,
    lastLearnGetStatus: null,
    redirectAborted: null,
  }
}

function noteGuardBlock(state, scope, reason, rawUrl, note) {
  state.blocked++
  note(`[${scope}] guard blocked ${reason} ${redactRouteIds(rawUrl)}`)
}

async function installBaselineGuard(ctx, scope, baseOrigin, note, state = createGuardState()) {
  // The shared runner guard stays installed and unchanged. This guard is added
  // last so it runs first: it fetches with redirects disabled and refuses every
  // browser 3xx response. No Location is forwarded or rewritten: Playwright
  // would otherwise continue later hops outside this route (including 307 POST
  // replays). Expected document GET chains are resolved read-only, with each
  // hop validated before its GET, by requestWithSafeRedirects before page.goto.
  await ctx.route('**/*', async (route) => {
    const req = route.request()
    let url
    try { url = new URL(req.url()) } catch {
      noteGuardBlock(state, scope, 'invalid-url', '', note)
      return route.abort()
    }
    const method = String(req.method() || 'GET').toUpperCase()
    const canonical = canonicalizePathname(url.pathname)
    const reason = classifyRequest({ url: url.href, method, baseOrigin, scope })
    if (reason) {
      noteGuardBlock(state, scope, reason, url.href, note)
      return route.abort()
    }
    try {
      // Preserve browser request headers (including Cookie) in memory only.
      // Never serialize or log headers/cookies/body.
      const reqHeaders = req && typeof req.allHeaders === 'function' ? await req.allHeaders() : undefined
      const fetchOpts = { maxRedirects: 0, timeout: 30000 }
      if (reqHeaders && typeof reqHeaders === 'object') fetchOpts.headers = reqHeaders
      const fetchResponse = async auth => {
        if (auth) {
          const cookies = await ctx.cookies(url.href)
          fetchOpts.headers = {...reqHeaders, cookie: cookies.map(c => `${c.name}=${c.value}`).join('; ')}
        }
        return route.fetch(fetchOpts)
      }
      const response = method === 'GET' || method === 'HEAD'
        ? await withAdminSession(ctx, fetchResponse) : await fetchResponse()
      const status = Number(response.status()) || 0
      // Categorical refusal: GET and login POST alike. The login form posts JSON
      // to /api/users/login (or /auth/test-login) and both routes answer 200, so
      // no expected capture needs a browser redirect. Fail safely instead of
      // handing an unchecked chain back to the browser.
      if (status >= 300 && status < 400) {
        state.redirectsRefused++
        const headers = response && typeof response.headers === 'function' ? (response.headers() || {}) : {}
        const location = typeof headers['location'] === 'string' ? headers['location'] : ''
        let destinationRedacted = '[missing]'
        let allowedDestination = false
        if (location.trim()) {
          // Validate destination before any request to it (none is made).
          const check = validateRedirectTarget({ location, fromUrl: url.href, baseOrigin })
          allowedDestination = check.ok === true
          if (check.ok && check.url) destinationRedacted = redactRouteIds(check.url)
          else {
            try { destinationRedacted = redactRouteIds(new URL(location, url.href).href) } catch { destinationRedacted = '[unparseable]' }
          }
        }
        state.redirectAborted = { status, source: redactRouteIds(url.href), destination: destinationRedacted, allowedDestination }
        note(`[${scope}] guard refused-3xx source=${redactRouteIds(url.href)} status=${status} destination=${destinationRedacted} allowedDestination=${allowedDestination}`)
        noteGuardBlock(state, scope, 'redirect-not-forwarded', url.href, note)
        return route.abort()
      }
      // route.fetch() runs through Playwright's API context: its Set-Cookie does
      // not enter the browser jar when the response is merely fulfilled. Forward
      // only the cookies returned by the validated same-origin login POST. No
      // cookie value, name or header is logged; only a boolean is exported.
      if (method === 'GET' && canonical === '/learn' && status >= 200 && status < 300) state.lastLearnGetStatus = status
      if (method === 'POST' && canonical !== null && LOGIN_POSTS.has(canonical)) {
        state.loginPosts++
        state.loginStatus = status
        if (status >= 200 && status < 300 && typeof ctx.addCookies === 'function') {
          const headers = response && typeof response.headers === 'function' ? (response.headers() || {}) : {}
          let copied = false
          for (const cookie of parseSetCookies(headers['set-cookie'])) {
            try {
              await ctx.addCookies([{
                name: cookie.name,
                value: cookie.value,
                url: baseOrigin + '/',
                httpOnly: cookie.httpOnly,
                secure: cookie.secure,
                sameSite: cookie.sameSite,
              }])
              copied = true
            } catch {
              // Typed only: cookie details and raw errors are never serialized.
            }
          }
          if (copied) state.sessionCookiePresent = true
        }
      }
      return route.fulfill({ response })
    } catch {
      // Typed abort only; never log a raw error or response body.
      noteGuardBlock(state, scope, 'fetch-failed', url.href, note)
      return route.abort()
    }
  })
  return state
}

async function initThemedContext(browser, vp, theme, baseUrl, baseOrigin, scope, installNetworkGuard, note, q2b, guardState = createGuardState()) {
  if (!isAllowedOrigin(baseOrigin)) {
    const err = new Error('invalid base origin')
    err.code = 'context-init'
    throw err
  }
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    locale: 'he-IL',
    colorScheme: theme,
    isMobile: vp.isMobile,
    hasTouch: vp.hasTouch,
    serviceWorkers: 'block',
    extraHTTPHeaders: { Origin: String(baseOrigin) },
  })
  try {
    if (typeof ctx.setDefaultTimeout === 'function') ctx.setDefaultTimeout(30000)
    if (typeof ctx.setDefaultNavigationTimeout === 'function') ctx.setDefaultNavigationTimeout(90000)
    await installNetworkGuard(ctx, scope)
    await ctx.addInitScript((choice) => {
      try { window.localStorage.setItem('tdspace-preview-theme', choice) } catch {}
      // Payload admin's own theme choice is read from browser storage; seeding a
      // synthetic light/dark value is a local QA setup only, never an app change.
      try { window.localStorage.setItem('theme', choice) } catch {}
    }, theme)
    // url alone supplies the domain; path with url is mutually exclusive in Playwright.
    await ctx.addCookies([{
      name: COOKIE_NAME,
      value: theme,
      url: baseUrl + '/',
      sameSite: 'Lax',
      secure: String(baseOrigin).startsWith('https:'),
    }])
    // T12/card discovery: reuse the pure picker and its in-page snapshot collector.
    await ctx.addInitScript(`window.Q2B_pickVideoCourse = ${q2b.Q2B_pickVideoCourse.toString()}`)
    await installBaselineGuard(ctx, scope, baseOrigin, note, guardState)
    return ctx
  } catch (err) {
    // Callers register the context for cleanup only after this returns.
    await ctx.close().catch(() => {})
    throw err
  }
}

function attachConsoleCount(page) {
  let count = 0
  page.on('console', (msg) => { if (msg.type() === 'error') count++ })
  page.on('pageerror', () => { count++ })
  return () => count
}

function createLoginDiagnostics() {
  return {
    stage: 'login-form',
    postCount: 0,
    postStatus: null,
    sessionCookiePresent: false,
    finalPath: '[redacted]',
    finalStatus: null,
    identitySource: 'none',
    identityEmailMatch: null,
    identityRoleLearner: null,
    identityIdMatch: null,
    identityOk: false,
    ok: false,
  }
}

function noteLoginDiagnostics(scope, diagnostics, note, page = null) {
  if (page && diagnostics.finalPath === '[redacted]') {
    try {
      const current = String(page.url() || '')
      if (/^https?:\/\//i.test(current)) diagnostics.finalPath = redactRouteIds(current)
    } catch {}
  }
  // Structured only: no credentials, cookie content, response JSON, names or raw errors.
  note(`[${scope}] login-diagnostics stage=${diagnostics.stage} postCount=${diagnostics.postCount} status=${diagnostics.postStatus} cookie=${diagnostics.sessionCookiePresent} finalStatus=${diagnostics.finalStatus} final=${diagnostics.finalPath} identitySource=${diagnostics.identitySource} identityEmailMatch=${diagnostics.identityEmailMatch} identityRoleLearner=${diagnostics.identityRoleLearner} identityIdMatch=${diagnostics.identityIdMatch} identityOk=${diagnostics.identityOk}`)
}

function loginFailure(code, stage) {
  const err = new Error('login setup refused')
  err.code = code
  err.stage = stage
  return err
}

function isStagingOrigin(baseOrigin) {
  return String(baseOrigin || '') === STAGING_ORIGIN
}

// Explicit-only policy: there is no silent default learner id. Every caller of
// the shared capture/login helpers must name the dedicated learner it expects.
function normalizeExpectedLearnerId(expectedLearnerId) {
  const value = typeof expectedLearnerId === 'number' ? expectedLearnerId : Number.NaN
  if (!Number.isSafeInteger(value) || value <= 0) return { ok: false, value: null, explicit: true }
  return { ok: true, value, explicit: true }
}

// Strict parsing for operator-supplied environment/CLI values. Only a canonical
// positive decimal integer string is accepted (no spaces, signs, hex, exponent,
// leading zeros, arrays or coerced objects).
function parseExpectedLearnerIdFromEnv(raw) {
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) return { ok: false, reason: 'expected-learner-id-invalid' }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) return { ok: false, reason: 'expected-learner-id-invalid' }
  return { ok: true, value }
}

function dedicatedLearnerClass(expectedLearnerId) {
  return `dedicated-id-${expectedLearnerId}`
}

function buildCaptureIdentity({ expectedLearnerId, identityVerified } = {}) {
  const policy = normalizeExpectedLearnerId(expectedLearnerId)
  if (!policy.ok) return null
  return {
    schemaVersion: CAPTURE_IDENTITY_SCHEMA,
    expectedLearnerId: policy.value,
    learnerClass: dedicatedLearnerClass(policy.value),
    identityVerified: identityVerified === true,
  }
}

function validateCaptureIdentity(binding, { expectedLearnerId } = {}) {
  const errors = []
  if (!binding || typeof binding !== 'object' || Array.isArray(binding)) {
    return { ok: false, errors: ['capture-identity-missing'], value: null }
  }
  const allowed = new Set(['schemaVersion', 'expectedLearnerId', 'learnerClass', 'identityVerified'])
  for (const key of Object.keys(binding)) if (!allowed.has(key)) errors.push(`capture-identity-unknown-key:${key}`)
  if (binding.schemaVersion !== CAPTURE_IDENTITY_SCHEMA) errors.push('capture-identity-schema-version')
  const policy = normalizeExpectedLearnerId(binding.expectedLearnerId)
  if (!policy.ok) errors.push('capture-identity-expected-learner-id-invalid')
  if (typeof binding.learnerClass !== 'string' || !binding.learnerClass) errors.push('capture-identity-learner-class-invalid')
  else if (policy.ok && binding.learnerClass !== dedicatedLearnerClass(policy.value)) errors.push('capture-identity-learner-class-mismatch')
  if (typeof binding.identityVerified !== 'boolean') errors.push('capture-identity-verified-invalid')
  if (expectedLearnerId !== undefined) {
    const expected = normalizeExpectedLearnerId(expectedLearnerId)
    if (!expected.ok) errors.push('capture-identity-expected-policy-invalid')
    else if (policy.ok && policy.value !== expected.value) errors.push('capture-identity-learner-id-mismatch')
  }
  return {
    ok: errors.length === 0,
    errors,
    value: errors.length === 0 ? {
      schemaVersion: CAPTURE_IDENTITY_SCHEMA,
      expectedLearnerId: policy.value,
      learnerClass: dedicatedLearnerClass(policy.value),
      identityVerified: binding.identityVerified,
    } : null,
  }
}

// Read the binding from an already authenticated manifest (its raw SHA pins the
// bytes). Returns null when the manifest predates the binding (legacy baseline).
function extractCaptureIdentity(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null
  const binding = manifest.captureIdentity
  if (binding === undefined) return null
  const result = validateCaptureIdentity(binding)
  return result.ok ? result.value : { invalid: true, raw: binding }
}

function evaluateLoginIdentity(body, expectedEmail, baseOrigin, expectedLearnerId) {
  const policy = normalizeExpectedLearnerId(expectedLearnerId)
  if (!policy.ok) {
    return { source: 'none', emailMatch: null, roleLearner: null, idMatch: null, ok: false, reasonCode: 'identity-id' }
  }
  const empty = { source: 'none', emailMatch: null, roleLearner: null, idMatch: null, ok: false, reasonCode: 'identity-missing' }
  if (!body || typeof body !== 'object') return empty
  const user = body.user && typeof body.user === 'object' ? body.user : (body.id !== undefined || body.email !== undefined || body.role !== undefined ? body : null)
  if (!user || typeof user !== 'object') return empty
  const expected = String(expectedEmail == null ? '' : expectedEmail).trim().toLowerCase()
  const actualEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : ''
  const emailMatch = expected.length > 0 && actualEmail === expected
  const roleLearner = user.role === 'learner'
  const staging = isStagingOrigin(baseOrigin)
  let idMatch = null
  const hasId = Object.prototype.hasOwnProperty.call(user, 'id') && user.id !== null && user.id !== ''
  if (hasId) {
    if (staging) {
      // Explicit policies accept JSON integers and canonical decimal ID strings,
      // never coercible arrays, booleans, hex/exponent strings or unsafe IDs.
      const validId = (typeof user.id === 'number' || (typeof user.id === 'string' && /^[1-9]\d*$/.test(user.id)))
        && Number.isSafeInteger(Number(user.id)) && Number(user.id) > 0
      idMatch = validId && Number(user.id) === policy.value
    }
    else idMatch = true // localhost/disposable: presence only, no staging id constraint
  } else {
    // An explicit dedicated policy always requires an actual matching response
    // id on staging; a missing id never silently inherits a legacy default.
    idMatch = staging ? false : null
  }
  let reasonCode = null
  if (!emailMatch) reasonCode = 'identity-email'
  else if (!roleLearner) reasonCode = 'identity-role'
  else if (staging && idMatch === false) reasonCode = 'identity-id'
  const ok = emailMatch && roleLearner && !(staging && idMatch === false)
  return { source: 'none', emailMatch, roleLearner, idMatch, ok, reasonCode: ok ? null : (reasonCode || 'identity-unverified') }
}

async function readUsersMeIdentity(requestContext, baseOrigin, expectedEmail, expectedLearnerId) {
  try {
    const meUrl = new URL('/api/users/me', baseOrigin).href
    // Safe GET resolver: validate before GET, no redirects auto.
    const resolved = await requestWithSafeRedirects(requestContext, meUrl, baseOrigin, { timeout: 20000, maxRedirects: 0 })
    if (!resolved.ok || resolved.status !== 200) {
      return { source: 'none', emailMatch: null, roleLearner: null, idMatch: null, ok: false, reasonCode: 'identity-missing' }
    }
    let body = null
    try { body = await resolved.response.json() } catch { body = null }
    const identity = evaluateLoginIdentity(body, expectedEmail, baseOrigin, expectedLearnerId)
    if (identity.ok) identity.source = 'users-me'
    return identity
  } catch {
    return { source: 'none', emailMatch: null, roleLearner: null, idMatch: null, ok: false, reasonCode: 'identity-missing' }
  }
}

function isKnownRedirectAbortTransient(err, guardState) {
  // Recover only the typed transient caused by our own guard refusing a browser 3xx.
  // Never swallow preflight navigation refusals or unrelated errors.
  if (!guardState || guardState.redirectsRefused < 1 || !guardState.redirectAborted) return false
  const aborted = guardState.redirectAborted
  if (!aborted || aborted.allowedDestination !== true || typeof aborted.source !== 'string' || !aborted.source) return false
  if (!err || typeof err !== 'object') return false
  const code = String(err.code || '')
  if (code === 'navigation-refused' || code.startsWith('login-setup:')) return false
  const name = String(err.name || '')
  if (name === 'TypeError' || name === 'ReferenceError') return false
  const message = String(err.message || '')
  return /ERR_ABORTED|ERR_FAILED|navigation interrupted/i.test(message)
}

async function loginViaRealForm(page, ctx, requestContext, baseUrl, baseOrigin, email, password, scope, note, guardState = createGuardState(), expectedLearnerId = undefined) {
  const diagnostics = createLoginDiagnostics()
  try {
    // Fail closed before any navigation/form interaction when the caller did not
    // supply an explicit, valid expected learner id.
    if (!normalizeExpectedLearnerId(expectedLearnerId).ok) {
      diagnostics.stage = 'identity'
      throw loginFailure('identity-id', 'identity')
    }
    await navigateSafely(page, requestContext, baseUrl + '/login?next=/learn', baseOrigin, scope, note)
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
    // The login page renders the Google form before the password form when Google
    // is configured. Scope every interaction to the exact form owning the password
    // input; never fill or click the first page-wide email input or submit button.
    const form = page.locator('form:has(input[type=password], input[name=password])')
    const formCount = await form.count()
    if (formCount !== 1) throw loginFailure('unresolved-login-form', 'login-form')
    await form.locator('input[name=email], input[type=email]').fill(email)
    await form.locator('input[type=password], input[name=password]').fill(password)

    const isLoginPost = (response) => {
      try {
        if (response.request().method() !== 'POST') return false
        const url = new URL(response.url())
        const pathname = canonicalizePathname(url.pathname)
        return url.origin === baseOrigin && pathname !== null && LOGIN_POSTS.has(pathname)
      } catch { return false }
    }

    // Wait for the POST response explicitly BEFORE clicking. Do NOT depend on the
    // app's automatic window.location.replace('/learn') GET: that GET may be a 3xx
    // our guard refuses, and the robust official runner opens /learn explicitly.
    const postPromise = page.waitForResponse(isLoginPost, { timeout: 30000 }).catch(() => null)
    await form.locator('button[type=submit]').click()
    const postResponse = await postPromise
    diagnostics.stage = 'login-post'
    diagnostics.postCount = guardState.loginPosts || (postResponse ? 1 : 0)
    diagnostics.postStatus = postResponse
      ? Number(postResponse.status()) || 0
      : (guardState.loginStatus == null ? null : Number(guardState.loginStatus))
    if (diagnostics.postCount < 1 || !(diagnostics.postStatus >= 200 && diagnostics.postStatus < 300)) {
      throw loginFailure('login-post-rejected', 'login-post')
    }

    // Inspect login JSON in memory only for boolean identity checks. Never
    // serialize JSON, token, name, email, or id values.
    diagnostics.stage = 'identity'
    let identity = { source: 'none', emailMatch: null, roleLearner: null, idMatch: null, ok: false, reasonCode: 'identity-missing' }
    try {
      const body = postResponse && typeof postResponse.json === 'function' ? await postResponse.json() : null
      if (body != null) {
        identity = evaluateLoginIdentity(body, email, baseOrigin, expectedLearnerId)
        if (identity.ok) identity.source = 'login-json'
      }
    } catch {
      // POST JSON unavailable; the /me fallback below still applies.
    }

    // The session cookie boolean is the only cookie fact exported. Check the
    // actual browser cookie jar (not just addCookies success).
    diagnostics.stage = 'session-cookie'
    let hasPayloadToken = false
    try {
      const cookies = typeof ctx.cookies === 'function' ? await ctx.cookies(baseOrigin + '/') : []
      hasPayloadToken = Array.isArray(cookies) && cookies.some((c) => c && c.name === 'payload-token' && typeof c.value === 'string' && c.value.length > 0)
    } catch {
      hasPayloadToken = false
    }
    diagnostics.sessionCookiePresent = hasPayloadToken
    if (!diagnostics.sessionCookiePresent) throw loginFailure('session-cookie-missing', 'session-cookie')

    // If missing user JSON identity, establish it via approved same-origin GET
    // /api/users/me through the safe GET resolver (validate before GET, no redirects).
    // Prefer meaningful POST mismatch evidence over a missing /me fallback, but
    // preserve failed /me reason/booleans when POST JSON was unavailable.
    diagnostics.stage = 'identity'
    const meaningfulMismatch = (value) => value && value.ok !== true && ['identity-email', 'identity-role', 'identity-id'].includes(String(value.reasonCode || ''))
    if (!identity.ok && !meaningfulMismatch(identity)) {
      identity = await readUsersMeIdentity(requestContext, baseOrigin, email, expectedLearnerId)
    }
    diagnostics.identitySource = identity.source
    diagnostics.identityEmailMatch = identity.emailMatch
    diagnostics.identityRoleLearner = identity.roleLearner
    diagnostics.identityIdMatch = identity.idMatch
    diagnostics.identityOk = identity.ok === true
    if (!diagnostics.identityOk) {
      const reason = identity.reasonCode || 'identity-unverified'
      throw loginFailure(reason, 'identity')
    }

    // Explicitly navigate to /learn after validated login+cookie+identity.
    // Do not count a 3xx as authenticated; navigateSafely preflights with
    // maxRedirects 0 and page.goto returns the actual document response.
    diagnostics.stage = 'authenticated-page'
    let navResponse = null
    try {
      navResponse = await navigateSafely(page, requestContext, baseUrl + '/learn', baseOrigin, scope, note, 30000)
    } catch (err) {
      // If the app's automatic navigation caused a known redirect-abort transient,
      // recover only that typed case with one fresh safe navigation.
      if (isKnownRedirectAbortTransient(err, guardState)) {
        navResponse = await navigateSafely(page, requestContext, baseUrl + '/learn', baseOrigin, scope, note, 30000)
      } else {
        throw err
      }
    }
    const navStatus = navResponse && typeof navResponse.status === 'function' ? Number(navResponse.status()) || 0 : 0
    diagnostics.finalStatus = navStatus
    // Only HTTP 200 proves the authenticated page was served (not a 3xx).
    if (navStatus !== 200) throw loginFailure('authenticated-page-missing', 'authenticated-page')
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})

    let finalUrl = ''
    try { finalUrl = String(page.url() || '') } catch {}
    let finalPath = null
    try { finalPath = new URL(finalUrl).pathname } catch {}
    // startsWith('/learn') is deliberately NOT enough: require exact final path.
    if (finalPath !== '/learn') throw loginFailure('authenticated-final-path', 'authenticated-page')
    diagnostics.finalPath = redactRouteIds(finalUrl)
    diagnostics.stage = 'authenticated'
    diagnostics.ok = true
    return diagnostics
  } catch (err) {
    if (err && typeof err === 'object' && err.code) {
      const wrapped = new Error('login setup refused')
      wrapped.code = `login-setup:${err.code}`
      wrapped.diagnostics = diagnostics
      throw wrapped
    }
    const wrapped = loginFailure('login-setup', diagnostics.stage)
    wrapped.diagnostics = diagnostics
    throw wrapped
  } finally {
    noteLoginDiagnostics(scope, diagnostics, note, page)
  }
}

/** In-page probe. Named so tests can serialize and run it in an offline vm with a fake DOM. */
function snapshotInPage({ allowedEmails, expectedEmail, cookieName, storageKey, demoNames, nameMarkers }) {
    const root = document.documentElement
    const body = document.body
    const style = (el) => el ? window.getComputedStyle(el) : null
    const visible = (el) => {
      if (!el) return false
      const s = style(el)
      if (!s || s.display === 'none' || s.visibility === 'hidden' || el.hidden) return false
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    }
    const backgrounds = []
    for (let el = body; el; el = el.parentElement) {
      backgrounds.push(String(style(el)?.backgroundColor || ''))
      if (el === root) break
    }
    // Main design colors of the whole visible full page: scan every rendered
    // element, deduplicate by computed color string and record how it is used.
    // No DOM text, id, class or href is read into the inventory.
    const colorUsage = new Map()
    const roleOf = (el) => {
      const explicit = String(el.getAttribute ? (el.getAttribute('role') || '') : '').toLowerCase()
      const known = new Set(['button', 'link', 'heading', 'navigation', 'main', 'banner', 'contentinfo', 'dialog', 'img', 'textbox', 'tab', 'radio'])
      if (known.has(explicit)) return `role:${explicit}`
      const tag = String(el.tagName || '').toLowerCase()
      if (/^h[1-6]$/.test(tag)) return 'role:heading'
      if (tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea') return 'role:control'
      if (tag === 'nav') return 'role:navigation'
      if (tag === 'header') return 'role:banner'
      if (tag === 'footer') return 'role:contentinfo'
      if (tag === 'main') return 'role:main'
      return `tag:${tag || 'unknown'}`
    }
    const addColor = (value, property, role) => {
      const color = String(value == null ? '' : value).trim()
      if (!color || color === 'none' || color === 'transparent' || /^rgba\([^)]*,\s*0\s*\)$/i.test(color)) return
      let entry = colorUsage.get(color)
      if (!entry) {
        entry = { color, properties: [], roles: [], roleCount: 0 }
        colorUsage.set(color, entry)
      }
      if (!entry.properties.includes(property)) entry.properties.push(property)
      if (!entry.roles.includes(role)) {
        entry.roleCount++
        if (entry.roles.length < 8) entry.roles.push(role)
      }
    }
    const elements = [body, ...Array.from(document.querySelectorAll('body *'))]
    for (const el of elements) {
      if (!visible(el)) continue
      const s = style(el)
      if (!s) continue
      const role = roleOf(el)
      addColor(s.color, 'foreground', role)
      addColor(s.backgroundColor, 'background', role)
      for (const property of ['borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor']) {
        addColor(s[property], 'border', role)
      }
      const image = String(s.backgroundImage || '')
      if (/gradient/i.test(image)) {
        const stops = image.match(/rgba?\([^)]+\)|#[0-9a-f]{3,8}\b/gi) || []
        for (const stop of stops) addColor(stop, 'background-image', role)
      }
      // SVG presentational colors are computed properties on SVG elements.
      addColor(s.fill, 'fill', role)
      addColor(s.stroke, 'stroke', role)
    }
    const designColors = Array.from(colorUsage.values())
    const cookiePart = String(document.cookie || '').split(';').map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + '='))
    let stored = null
    try { stored = window.localStorage.getItem(storageKey) } catch {}
    // Learner pages paint data-dark/data-light; the Payload admin layout uses
    // data-theme. Resolve the OS default when Payload says auto/system, without
    // changing either app or attribute.
    let applied = 'none'
    let themeMechanism = 'none'
    if (root.hasAttribute('data-dark') && !root.hasAttribute('data-light')) {
      applied = 'dark'
      themeMechanism = 'learner-attributes'
    } else if (root.hasAttribute('data-light') && !root.hasAttribute('data-dark')) {
      applied = 'light'
      themeMechanism = 'learner-attributes'
    } else {
      const dataTheme = String(root.getAttribute ? (root.getAttribute('data-theme') || '') : '').trim().toLowerCase()
      if (dataTheme === 'light' || dataTheme === 'dark') {
        applied = dataTheme
        themeMechanism = 'payload-data-theme'
      } else {
        let prefersDark = false
        try {
          prefersDark = typeof window.matchMedia === 'function'
            ? window.matchMedia('(prefers-color-scheme: dark)').matches
            : String(root.style && root.style.colorScheme || '') === 'dark'
        } catch {}
        applied = prefersDark ? 'dark' : 'light'
        themeMechanism = dataTheme ? 'payload-data-theme-auto' : 'color-scheme'
      }
    }
    const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
    const sources = [body ? body.innerText : '']
    for (const el of Array.from(document.querySelectorAll('input:not([type=password]), textarea'))) {
      if (visible(el)) sources.push(String(el.value || ''))
    }
    const emails = sources.join('\n').match(emailPattern) || []
    // Only the supplied synthetic identity and the exact public support mailbox
    // are allowed. No wildcard, domain or substring match; every other rendered
    // address (including a real person's mailbox) remains a failing PII finding.
    const allowed = new Set((Array.isArray(allowedEmails) && allowedEmails.length ? allowedEmails : [expectedEmail])
      .map((value) => String(value == null ? '' : value).trim().toLowerCase()).filter(Boolean))
    const unexpectedEmails = emails.filter((email) => !allowed.has(email.toLowerCase())).length
    let nameDisplayed = false
    let nameMatches = false
    const nameLabel = Array.from(document.querySelectorAll('h2, p, span')).find((el) =>
      el.children.length === 0 && (el.textContent || '').trim() === 'שם' && visible(el))
    if (nameLabel && nameLabel.parentElement) {
      const siblings = Array.from(nameLabel.parentElement.children)
      const value = siblings[siblings.indexOf(nameLabel) + 1]
      if (value && value.children.length === 0 && visible(value)) {
        nameDisplayed = true
        nameMatches = Array.isArray(demoNames) && demoNames.includes((value.textContent || '').trim())
      }
    }
    // Record only the required-mask boolean, never the name or surrounding text.
    const publicNameRendered = (Array.isArray(nameMarkers) ? nameMarkers : []).some((selector) =>
      Array.from(document.querySelectorAll(selector)).some((el) =>
        visible(el) && String(el.textContent || '').trim().length > 0))
    const bodyStyle = style(body)
    const denied = Array.from(document.querySelectorAll('h1, p')).some((el) =>
      el.children.length === 0 && visible(el) && (el.textContent || '').includes('אין לך הרשאת ניהול'))
    const loginForm = !!document.querySelector('input[name=email], input[type=password]')
    return {
      finalUrl: window.location.href,
      // Titles can repeat display names outside the known DOM markers. Omit them
      // inside the browser, before serialization, rather than guess at PII.
      title: '',
      applied,
      themeMechanism,
      colorScheme: String(root.style.colorScheme || ''),
      stored,
      cookie: cookiePart ? decodeURIComponent(cookiePart.slice(cookieName.length + 1)) : null,
      scrollHeight: root.scrollHeight,
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      bodyBackground: String(bodyStyle?.backgroundColor || ''),
      bodyTextColor: String(bodyStyle?.color || ''),
      backgroundChain: backgrounds.slice(0, 8),
      designColors,
      pii: { unexpectedEmails, renderedEmailCount: emails.length, publicNameRendered },
      identity: { nameDisplayed, matches: nameMatches },
      adminScreen: denied ? 'access-denied' : loginForm ? 'login'
        : document.querySelector('.dashboard') ? 'dashboard' : 'unknown',
    }
}

async function snapshotPage(page, { expectedEmail }) {
  return page.evaluate(snapshotInPage, {
    expectedEmail,
    allowedEmails: [expectedEmail, SUPPORT_EMAIL],
    cookieName: COOKIE_NAME,
    storageKey: STORAGE_KEY,
    demoNames: Array.from(DEMO_DISPLAY_NAMES),
    nameMarkers: [...PUBLIC_NAME_MARKERS],
  })
}

function failureCapture(entry, reason) {
  return {
    pageKey: entry.pageKey,
    reason: entry.reason,
    auth: entry.auth,
    routeTemplate: redactRouteIds(entry.routeTemplate),
    requestedPath: redactRouteIds(entry.routeTemplate),
    finalPath: '[not-navigated]',
    status: null,
    requestedTheme: entry.theme,
    appliedTheme: 'none',
    themeMechanism: 'none',
    width: entry.width,
    height: entry.height,
    adminScreen: 'unknown',
    loginDiagnostics: null,
    guardOwner: 'none',
    guardBlocked: 0,
    title: '',
    scrollHeight: 0,
    scrollWidth: 0,
    clientWidth: 0,
    horizontalOverflow: false,
    bodyBackground: '',
    bodyTextColor: '',
    designColors: [],
    consoleErrorCount: 0,
    screenshot: null,
    screenshotKind: null,
    png: null,
    luminance: null,
    luminanceDirection: null,
    ok: false,
    preReasons: [reason],
    reasons: [reason],
    gap: reason,
  }
}

// Shared by every capture, including discovered lessons. Pre-paint theme attributes
// alone are insufficient: rendered theme controls must also reflect the choice.
function captureReadyInPage(requestedTheme) {
  const root = document.documentElement
  const light = root.hasAttribute('data-light')
  const dark = root.hasAttribute('data-dark')
  const payloadTheme = root.getAttribute('data-theme')
  const applied = light !== dark ? (light ? 'light' : 'dark')
    : ['auto', 'system'].includes(payloadTheme)
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : payloadTheme
  if ((light && dark) || applied !== requestedTheme || document.fonts.status !== 'loaded') return false
  const visible = (el) => {
    const style = window.getComputedStyle(el)
    return el.getClientRects().length > 0 && style.visibility !== 'hidden' && style.visibility !== 'collapse'
  }
  const themeTrigger = document.querySelector('button[aria-label="ערכת צבעים"][aria-haspopup="menu"]')
  if (themeTrigger && (themeTrigger.disabled || themeTrigger.getAttribute('aria-expanded') === null)) return false
  const themeControls = Array.from(document.querySelectorAll('[data-theme-mode]')).filter(visible)
  if (themeControls.length && !themeControls.some((el) =>
    el.getAttribute('data-theme-mode') === requestedTheme && el.getAttribute('aria-checked') === 'true')) return false
  return Array.from(document.querySelectorAll(
    'button, input[type="submit"], input[type="image"], [role="button"], [aria-busy="true"], [data-loading="true"]',
  )).filter(visible).every((el) => {
    const loading = el.getAttribute('aria-busy') === 'true' || el.getAttribute('data-loading') === 'true' ||
      el.classList.contains('Mui-loading') || el.classList.contains('MuiButton-loading')
    const submit = el.type === 'submit' || el.type === 'image'
    const themeControl = el.hasAttribute('data-theme-mode')
    return !loading && (!(submit || themeControl) || (!el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true'))
  })
}

async function waitForCaptureReady(page, requestedTheme, timeout = 15000) {
  try {
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 15000) throw new Error('invalid readiness deadline')
    const handle = await page.waitForFunction(captureReadyInPage, requestedTheme, { timeout, polling: 'raf' })
    await handle.dispose()
  } catch {
    // Never propagate browser error text, which can contain rendered private data.
    throw Object.assign(new Error('readiness-timeout'), { code: 'readiness-timeout' })
  }
}

async function buildCapture({ page, response, entry, expectedEmail, outDir, screenshotKind, consoleErrorCount, q2b, screenshotBytes = null, baseOrigin = null, loginDiagnostics = null, readinessTimeout = 15000, sensitiveValues = [], observer = null }) {
  await waitForCaptureReady(page, entry.theme, readinessTimeout)
  const snap = await snapshotPage(page, { expectedEmail })
  // Validate the REAL resolved identities in memory first. Redaction below is
  // only for serialization and must never turn a wrong course/lesson into a pass.
  const routeValidation = validateResolvedRoute({
    finalUrl: snap.finalUrl,
    expectedPaths: entry.expectedPaths || [],
    resolvedCourseId: entry.resolvedCourseId == null ? null : entry.resolvedCourseId,
    resolvedLessonId: entry.resolvedLessonId == null ? null : entry.resolvedLessonId,
    baseOrigin,
  })
  const preReasons = []
  const adminOverview = entry.requiresAdminDashboard
    ? await page.evaluate(inspectOverviewInPage).catch(() => null) : null
  if (entry.requiresAdminDashboard && adminOverview?.ok !== true) preReasons.push('admin-overview-layout')
  // Every rendered email, including unexpected identities, requires a live mask.
  // The shared helper proves the region before returning any bytes.
  // Function scope: the report's screenshot field needs this even when the
  // screenshot preflight refuses capture (screenshot stays null in that case).
  const fileName = `${entry.pageKey}-${entry.width}-${entry.theme}.png`
  const relative = path.posix.join(OUTPUT_DIRNAME, fileName)
  let png = null
  let masking = { status: 'refused', regions: 0 }
  if (!preReasons.length) {
    const absolute = path.join(outDir, OUTPUT_DIRNAME, fileName)
    let result
    try {
      result = await captureMaskedScreenshot(page, {
        fullPage: screenshotKind === 'fullPage',
        publicNameRequired: snap.pii.publicNameRendered,
        accountNameRequired: snap.identity.nameDisplayed,
        screenshotBytes,
        emailRequired: snap.pii.renderedEmailCount > 0 || snap.pii.unexpectedEmails > 0,
        sensitiveValues,
      })
    } catch {
      if (snap.pii.publicNameRendered) preReasons.push('personal-name-rendered')
      if (snap.identity.nameDisplayed && !snap.identity.matches) preReasons.push('demo-viewer-name-mismatch')
      preReasons.push('name-mask-unresolved')
    }
    if (result) {
      const { bytes } = result
      masking = result.masking
      const decoded = inspectPng(bytes)
      png = {
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
        bytes: bytes.length,
        width: decoded.width,
        height: decoded.height,
        fullPage: screenshotKind === 'fullPage',
        distinctColors: decoded.distinctColors,
        sampleCount: decoded.sampleCount,
        ok: decoded.ok,
        nonBlank: decoded.nonBlank,
        decodeReason: decoded.reason || null,
      }
      fs.writeFileSync(absolute, bytes)
    }
  }
  // Optional per-capture observer (CHI-9 post-deploy gate axe collection). It
  // runs while the page is alive and after the masked PNG is persisted, so the
  // screenshot state is unchanged. An observer failure fails the capture.
  let observed = null
  if (observer && !preReasons.length) {
    try { observed = await observer({ page, entry }) }
    catch { preReasons.push('observer-failed') }
  }
  let discovered = null
  if (entry.requiresVideoDiscovery || entry.requiresLessonDiscovery) {
    discovered = await page.evaluate(q2b.Q2B_discoverVideoCourse, {
      origin: new URL(snap.finalUrl).origin,
      forbiddenIds: FORBIDDEN_IDS,
    }).catch(() => null)
  }
  return {
    pageKey: entry.pageKey,
    reason: entry.reason,
    auth: entry.auth,
    routeTemplate: redactRouteIds(entry.routeTemplate),
    requestedPath: redactRouteIds(entry.routeTemplate),
    finalPath: redactRouteIds(snap.finalUrl),
    status: response ? response.status() : null,
    requestedTheme: entry.theme,
    width: entry.width,
    height: entry.height,
    appliedTheme: snap.applied,
    themeMechanism: snap.themeMechanism,
    colorScheme: snap.colorScheme,
    storedTheme: snap.stored,
    cookieTheme: snap.cookie,
    adminScreen: snap.adminScreen,
    ...(entry.requiresAdminDashboard ? { adminOverview } : {}),
    loginDiagnostics: loginDiagnostics ? JSON.parse(JSON.stringify(loginDiagnostics)) : null,
    guardOwner: 'none',
    guardBlocked: 0,
    stagingCommitSha: null,
    commitShaSource: 'unavailable',
    identity: { nameDisplayed: snap.identity.nameDisplayed, matchesDemoViewer: snap.identity.matches },
    title: sanitizeTitle(snap.title, expectedEmail),
    scrollHeight: snap.scrollHeight,
    scrollWidth: snap.scrollWidth,
    clientWidth: snap.clientWidth,
    horizontalOverflow: snap.scrollWidth > snap.clientWidth,
    bodyBackground: snap.bodyBackground,
    bodyTextColor: snap.bodyTextColor,
    designColors: snap.designColors,
    consoleErrorCount: consoleErrorCount(),
    screenshot: png ? relative : null,
    screenshotKind: png ? screenshotKind : null,
    png,
    masking,
    ...(observed === null ? {} : { observed }),
    luminance: effectiveBackgroundLuminance(snap.backgroundChain),
    luminanceDirection: null,
    discoveredVideo: entry.requiresVideoDiscovery || entry.requiresLessonDiscovery
      ? (discovered && /^\d+$/.test(String(discovered.id)) ? { source: discovered.source, forbidden: isForbiddenLessonPath(`/learn/${discovered.id}`) } : null)
      : undefined,
    preReasons,
    routeReasons: routeValidation.reasons,
    ok: false,
    reasons: [],
    gap: null,
  }
}

async function capturePage({ ctx, entry, baseUrl, baseOrigin, expectedEmail, outDir, screenshotKind, note, scope, screenshotBytes = null, loginDiagnostics = null, sensitiveValues = [], observer = null }) {
  let page = null
  let consoleErrorCount = () => 0
  try {
    page = await ctx.newPage()
    consoleErrorCount = attachConsoleCount(page)
    const target = entry.navigateUrl || baseUrl + entry.routeTemplate
    if (/\{[^{}]+\}/.test(target)) {
      const err = new Error('unresolved route template')
      err.code = 'unresolved-template'
      throw err
    }
    const response = await navigateSafely(page, ctx.request, target, baseOrigin, scope, note)
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
    return await buildCapture({
      page, response, entry, expectedEmail, outDir, screenshotKind, consoleErrorCount,
      q2b: require('./q2-focus-rings.cjs'), note, screenshotBytes, baseOrigin, loginDiagnostics, sensitiveValues, observer,
    })
  } catch (err) {
    return failureCapture(entry, safeCaptureErrorReason(err))
  } finally {
    if (page) await page.close().catch(() => {})
  }
}

async function discoverVideoAndLesson(ctx, entry, baseUrl, baseOrigin, expectedEmail, outDir, screenshotKind, note, scope, screenshotBytes = null, loginDiagnostics = null, observer = null) {
  let page = null
  let consoleErrorCount = () => 0
  try {
    page = await ctx.newPage()
    consoleErrorCount = attachConsoleCount(page)
    // Discover on the actual library page; never navigate a literal /learn/{id}.
    await navigateSafely(page, ctx.request, new URL('/learn', baseOrigin).href, baseOrigin, scope, note)
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
    const q2b = require('./q2-focus-rings.cjs')
    const picked = await page.evaluate(q2b.Q2B_discoverVideoCourse, {
      origin: baseOrigin,
      forbiddenIds: FORBIDDEN_IDS,
    }).catch(() => null)
    if (!picked || !/^\d+$/.test(String(picked.id)) || isForbiddenLessonPath(`/learn/${picked.id}`)) {
      return { capture: failureCapture(entry, 'no-video-course-discovered'), videoId: null, lesson: null }
    }
    // Navigate only to the validated discovered course. Real rewrite only: no
    // play/resume click and no progress write.
    const courseUrl = new URL(`/learn/${picked.id}`, baseOrigin).href
    const response = await navigateSafely(page, ctx.request, courseUrl, baseOrigin, scope, note)
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {})
    const deadline = Date.now() + REWRITE_TIMEOUT_MS
    let lesson = null
    while (Date.now() < deadline) {
      const current = new URL(page.url()).searchParams.get('lesson')
      if (current && /^\d+$/.test(current)) { lesson = current; break }
      await page.waitForTimeout(200)
    }
    const capture = await buildCapture({
      // The discovered id is used for in-memory validation only and is never
      // copied into the capture object or manifest.
      page, response, entry: { ...entry, resolvedCourseId: String(picked.id) },
      expectedEmail, outDir, screenshotKind, consoleErrorCount, q2b, screenshotBytes, baseOrigin, loginDiagnostics, observer,
    })
    capture.discoveredVideo = { source: picked.source, forbidden: false }
    return { capture, videoId: picked.id, lesson }
  } catch (err) {
    return { capture: failureCapture(entry, safeCaptureErrorReason(err)), videoId: null, lesson: null }
  } finally {
    if (page) await page.close().catch(() => {})
  }
}

function finalizeCaptures(captures) {
  for (const pageKey of Array.from(new Set(captures.map((c) => c.pageKey)))) {
    for (const vp of VIEWPORTS) {
      const light = captures.find((c) => c.pageKey === pageKey && c.width === vp.width && c.requestedTheme === 'light')
      const dark = captures.find((c) => c.pageKey === pageKey && c.width === vp.width && c.requestedTheme === 'dark')
      const direction = light && dark ? luminanceDirection(light.luminance, dark.luminance) : null
      for (const capture of [light, dark].filter(Boolean)) {
        capture.luminanceDirection = direction
        if (!light || !dark) capture.reasons.push('missing-pair')
      }
    }
  }
  for (const capture of captures) {
    const spec = PAGE_SPECS.find((s) => s.pageKey === capture.pageKey) || {}
    const evaluated = evaluateCapture({
      status: capture.status,
      finalPath: capture.finalPath,
      requestedPath: capture.requestedPath,
      expectedPaths: spec.expectedPaths || [],
      appliedTheme: capture.appliedTheme,
      requestedTheme: capture.requestedTheme,
      storedTheme: capture.storedTheme,
      cookieTheme: capture.cookieTheme,
      horizontalOverflow: capture.horizontalOverflow,
      png: capture.png,
      luminanceDirectionValue: capture.luminanceDirection,
      adminScreen: spec.isAdmin || spec.requiresAdminDashboard ? (capture.adminScreen || 'unknown') : undefined,
      requiresAdminDashboard: spec.requiresAdminDashboard,
      optionalUnavailable: spec.optionalUnavailable,
      alternateGap: spec.alternateGap,
    })
    const preserved = Array.isArray(capture.preReasons) ? [...capture.preReasons] : []
    const routeReasons = Array.isArray(capture.routeReasons) ? [...capture.routeReasons] : []
    const preflightGap = preserved.find((reason) => reason === 'personal-name-rendered' || reason === 'unexpected-email-rendered')
    const accountNameGap = preserved.includes('demo-viewer-name-mismatch') ? 'unverified-account-display-name' : null
    capture.reasons = [...preserved, ...routeReasons, ...evaluated.reasons]
    // Original failure reasons survive finalization; preflight, resolved-route
    // and navigation failures get an explicit failing gap instead of being
    // silently replaced by the redacted-template comparison. The account-name
    // mismatch becomes a privacy-safe explicit gap (no PNG, no name value).
    capture.gap = preflightGap || accountNameGap || (capture.status === null && preserved.length ? preserved[0] : routeReasons[0] || evaluated.gap)
    capture.ok = capture.reasons.length === 0
    delete capture.preReasons
    delete capture.routeReasons
    delete capture.discoveredVideo
  }
}

/**
 * Isolated visual baseline case. Every context is closed in finally; the runner
 * closes the browser and writes qa-report.json/qa-log.txt after this returns.
 */
async function runVisualBaselineCase({ browser, installNetworkGuard, record, note, redact, baseUrl, outDir, target, email, password, adminCredentialLoader = loadAdminCredentials, observer = null, expectedLearnerId = undefined, runnerSession = null }) {
  const scope = MODE
  const contexts = []
  let captures = []
  const gaps = []
  const ownerByCapture = {}
  const guardStates = new Map()
  let baseOrigin = null
  let screenshotKind = screenshotKindForEnv()
  let commit = { sha: null, source: 'unavailable', required: false, ok: false }
  let captureIdentity = null
  let manifestWritten = false

  const guardTotals = () => {
    const states = Array.from(guardStates.values())
    return {
      ownBlocked: states.reduce((sum, state) => sum + state.blocked, 0),
      redirectsRefused: states.reduce((sum, state) => sum + state.redirectsRefused, 0),
      loginPosts: states.reduce((sum, state) => sum + state.loginPosts, 0),
      sharedCounter: 'blocked',
      sharedValueInRunner: null,
    }
  }
  const writeManifest = () => {
    fs.mkdirSync(path.join(outDir, OUTPUT_DIRNAME), { recursive: true })
    sanitizer.writeManifestFile(path.join(outDir, OUTPUT_DIRNAME, 'manifest.json'), buildManifest({
      timestamp: new Date().toISOString(),
      stagingCommitSha: commit.sha,
      commitShaSource: commit.source,
      commitShaRequired: commit.required,
      commitShaOk: commit.ok,
      screenshotKind,
      captures,
      gaps,
      guard: guardTotals(),
      captureIdentity,
    }))
    manifestWritten = true
  }
  const cellKey = (capture) => `${capture.pageKey}|${capture.width}|${capture.requestedTheme}`
  const addCapture = (capture, owner) => {
    ownerByCapture[cellKey(capture)] = owner
    captures.push(capture)
  }
  const groupEntries = (auth, vp, theme) => buildMatrix().filter((item) =>
    item.auth === auth && item.width === vp.width && item.theme === theme)
  const setupFailures = (auth, vp, theme, owner, reason, diagnostics = null) => {
    // Exactly one capture record per matrix cell, even when setup itself fails.
    // Fill only missing cells; never duplicate or overwrite an existing capture.
    note(`[${scope}] ${auth} setup refused ${reason}`)
    for (const entry of groupEntries(auth, vp, theme)) {
      const key = `${entry.pageKey}|${entry.width}|${entry.requestedTheme}`
      if (captures.some((capture) => cellKey(capture) === key)) continue
      const capture = failureCapture(entry, reason)
      if (diagnostics) capture.loginDiagnostics = JSON.parse(JSON.stringify(diagnostics))
      addCapture(capture, owner)
    }
  }

  try {
    // No context, login or navigation is created unless the caller names an
    // explicit, valid dedicated learner id. This is a hard precondition of the
    // shared capture helper, not a fallback default.
    if (runnerSession) runnerSession.withLearnerIdentity(identity => { expectedLearnerId = identity.id; email = identity.email })
    const identityPolicy = normalizeExpectedLearnerId(expectedLearnerId)
    if (!identityPolicy.ok) {
      record({ scope, name: 'visual baseline expected learner id', ok: false, detail: 'reason=expected-learner-id-invalid' })
      gaps.push({ pageKey: 'identity', fails: true, reason: 'expected-learner-id-invalid' })
      writeManifest()
      return false
    }
    const check = checkRequest({ target, baseUrl })
    if (!check.ok) {
      record({ scope, name: 'visual baseline isolated request guard', ok: false, detail: `reason=${check.reason}` })
      gaps.push({ pageKey: 'request', fails: true, reason: check.reason })
      writeManifest()
      return false
    }
    baseOrigin = check.origin
    screenshotKind = screenshotKindForEnv()
    const q2b = require('./q2-focus-rings.cjs')
    fs.mkdirSync(path.join(outDir, OUTPUT_DIRNAME), { recursive: true })
    // No browser context is created before this gate: staging capture requires
    // the orchestrator's full 40-hex SHA; loopback may remain unknown.
    commit = readStagingCommitSha(null, baseUrl, baseOrigin)
    if (!commit.ok) {
      note(`[${scope}] commit gate refused source=${commit.source} required=${commit.required}`)
      record({ scope, name: 'visual baseline commit guard', ok: false, detail: `reason=${commit.source}` })
      gaps.push({ pageKey: 'commit', fails: true, reason: commit.source })
      writeManifest()
      return false
    }

    if (runnerSession) await runnerSession.ready()
    const adminCredentials = runnerSession ? {ok: true} : adminCredentialLoader({ target, baseUrl, checkRequest })

    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        const tag = `${vp.width}-${theme}`
        // Signed-out context: no login, capture every public screen.
        const signedOutScope = `${scope}:signed-out:${tag}`
        const signedOutOwner = `signed-out:${tag}`
        let outCtx = null
        const outState = createGuardState()
        try {
          outCtx = await initThemedContext(browser, vp, theme, baseUrl, baseOrigin, signedOutScope, installNetworkGuard, note, q2b, outState)
          if (runnerSession) await runnerSession.attachGate(outCtx)
          contexts.push(outCtx)
          guardStates.set(signedOutOwner, outState)
          for (const entry of groupEntries('signed-out', vp, theme)) {
            addCapture(await capturePage({ ctx: outCtx, entry, baseUrl, baseOrigin, expectedEmail: email, outDir, screenshotKind, note, scope: signedOutScope, observer }), signedOutOwner)
          }
        } catch (err) {
          setupFailures('signed-out', vp, theme, signedOutOwner, `setup-failed:context-init:${safeCaptureErrorReason(err)}`)
        } finally {
          if (outCtx) await outCtx.close().catch(() => {})
        }

        // Signed-in contexts reuse the verified enrollment session in a full run.
        // Standalone callers retain the explicit real-form login contract.
        const inScope = `${scope}:signed-in:${tag}`
        const signedInOwner = `signed-in:${tag}`
        let inCtx = null
        let signedInStage = 'context-init'
        const inState = createGuardState()
        try {
          inCtx = await initThemedContext(browser, vp, theme, baseUrl, baseOrigin, inScope, installNetworkGuard, note, q2b, inState)
          if (runnerSession) await runnerSession.attachGate(inCtx)
          contexts.push(inCtx)
          guardStates.set(signedInOwner, inState)
          signedInStage = 'login'
          let diagnostics = createLoginDiagnostics()
          signedInStage = 'login-page'
          if (runnerSession) diagnostics = await runnerSession.attachLearner(inCtx)
          else {
            const loginPage = await inCtx.newPage()
            try {
              diagnostics = await loginViaRealForm(loginPage, inCtx, inCtx.request, baseUrl, baseOrigin, email, password, inScope, note, inState, expectedLearnerId)
            } finally {
              await loginPage.close().catch(() => {})
            }
          }
          signedInStage = 'capture-pass'
          let videoId = null
          let lesson = null
          for (const entry of groupEntries('signed-in', vp, theme)) {
            if (entry.requiresVideoDiscovery) {
              const result = await discoverVideoAndLesson(inCtx, entry, baseUrl, baseOrigin, email, outDir, screenshotKind, note, inScope, null, diagnostics, observer)
              addCapture(result.capture, signedInOwner)
              videoId = result.videoId
              lesson = result.lesson
              continue
            }
            if (entry.requiresLessonDiscovery) {
              if (!videoId || !lesson) {
                const capture = failureCapture(entry, videoId ? 'no-lesson-discovered' : 'no-video-course-discovered')
                capture.loginDiagnostics = JSON.parse(JSON.stringify(diagnostics))
                addCapture(capture, signedInOwner)
              } else {
                // Keep the serialized route a redacted template; the resolved ids
                // exist only in navigateUrl and in in-memory validation fields.
                addCapture(await capturePage({
                  ctx: inCtx,
                  entry: {
                    ...entry,
                    routeTemplate: '/learn/{id}?lesson={id}',
                    navigateUrl: `${baseOrigin}/learn/${videoId}?lesson=${lesson}`,
                    resolvedCourseId: String(videoId),
                    resolvedLessonId: String(lesson),
                  },
                  baseUrl, baseOrigin, expectedEmail: email, outDir, screenshotKind, note, scope: inScope, loginDiagnostics: diagnostics, observer,
                }), signedInOwner)
              }
              continue
            }
            addCapture(await capturePage({
              ctx: inCtx, entry, baseUrl, baseOrigin, expectedEmail: email, outDir, screenshotKind, note, scope: inScope, loginDiagnostics: diagnostics, observer,
            }), signedInOwner)
          }
        } catch (err) {
          const loginError = signedInStage.startsWith('login')
            && err && typeof err === 'object' && String(err.code || '').startsWith('login-setup')
          const diag = loginError ? createLoginDiagnostics() : null
          if (diag) {
            const src = (err && typeof err === 'object' && err.diagnostics && typeof err.diagnostics === 'object') ? err.diagnostics : null
            diag.stage = src ? String(src.stage || err.code || 'login-setup') : String(err.code || 'login-setup')
            diag.postCount = src && src.postCount != null ? src.postCount : inState.loginPosts
            diag.postStatus = src && src.postStatus !== undefined ? src.postStatus : inState.loginStatus
            diag.sessionCookiePresent = src && src.sessionCookiePresent !== undefined ? src.sessionCookiePresent : inState.sessionCookiePresent
            diag.finalPath = src && src.finalPath ? String(src.finalPath) : '[redacted]'
            diag.finalStatus = src && src.finalStatus !== undefined ? src.finalStatus : null
            diag.identitySource = src && src.identitySource ? String(src.identitySource) : 'none'
            diag.identityEmailMatch = src && src.identityEmailMatch !== undefined ? src.identityEmailMatch : null
            diag.identityRoleLearner = src && src.identityRoleLearner !== undefined ? src.identityRoleLearner : null
            diag.identityIdMatch = src && src.identityIdMatch !== undefined ? src.identityIdMatch : null
            diag.identityOk = src && src.identityOk !== undefined ? src.identityOk : false
          }
          const label = diag ? String((err && err.code) || diag.stage) : `${signedInStage}:${safeCaptureErrorReason(err)}`
          setupFailures('signed-in', vp, theme, signedInOwner, `setup-failed:${label}`, diag)
        } finally {
          if (inCtx) await inCtx.close().catch(() => {})
        }

        // A separate context prevents admin cookies from affecting learner denial.
        const adminOwner = `admin:${tag}`
        const adminScope = `${scope}:${adminOwner}`
        const adminState = createGuardState()
        let adminCtx = null
        try {
          if (!adminCredentials.ok) {
            setupFailures('admin', vp, theme, adminOwner, adminCredentials.reason)
          } else {
            adminCtx = await initThemedContext(browser, vp, theme, baseUrl, baseOrigin, adminScope, installNetworkGuard, note, q2b, adminState)
            if (runnerSession) await runnerSession.attachGate(adminCtx)
            contexts.push(adminCtx)
            guardStates.set(adminOwner, adminState)
            const identity = runnerSession ? await runnerSession.bindAdmin(adminCtx) : await loginAdmin({ ctx: adminCtx, baseOrigin, credentials: adminCredentials,
              checkRequest, navigateSafely, requestWithSafeRedirects, scope: adminScope, note })
            for (const entry of groupEntries('admin', vp, theme)) {
              addCapture(await capturePage({ ctx: adminCtx, entry, baseUrl, baseOrigin,
                expectedEmail: identity.expectedEmail || adminCredentials.email, sensitiveValues: identity.sensitiveValues,
                outDir, screenshotKind, note, scope: adminScope, observer }), adminOwner)
            }
          }
        } catch {
          setupFailures('admin', vp, theme, adminOwner, 'admin-login-or-context-refused')
        } finally {
          if (adminCtx) await adminCtx.close().catch(() => {})
        }
      }
    }

    finalizeCaptures(captures)
    for (const capture of captures) {
      if (capture.gap) gaps.push({
        pageKey: capture.pageKey, width: capture.width, theme: capture.requestedTheme,
        fails: !capture.ok,
        na: capture.gap.startsWith('unavailable-page') || capture.gap === 'unverified-account-display-name',
        reason: capture.gap,
      })
    }
    const guard = guardTotals()
    captures = attachGuardCounts(withCommitInfo(captures, commit), Object.fromEntries(
      Array.from(guardStates.entries()).map(([owner, state]) => [owner, state.blocked])), ownerByCapture)
    // Privacy-safe binding: only an explicit id/class plus a boolean derived from
    // actual successful learner login diagnostics. No email, name, token or cookie.
    // Only actual login diagnostics decide verification: a failed login writes
    // identityOk=false and is never treated as verified. Captures that failed for
    // unrelated reasons carry no login diagnostics and do not assert anything.
    const loginDiagnostics = captures.map((capture) => capture.loginDiagnostics).filter(Boolean)
    const identityVerified = loginDiagnostics.length > 0 && loginDiagnostics.every((d) =>
      d.identityOk === true && d.identityIdMatch === true
      && d.identityEmailMatch === true && d.identityRoleLearner === true)
    captureIdentity = buildCaptureIdentity({ expectedLearnerId: identityPolicy.value, identityVerified })
    writeManifest()
    for (const capture of captures) {
      record({
        scope,
        name: `${capture.pageKey} ${capture.width}-${capture.requestedTheme}`,
        ok: capture.ok,
        detail: `status=${capture.status} requested=${capture.requestedPath} final=${capture.finalPath} theme=${capture.requestedTheme}/${capture.appliedTheme} mechanism=${capture.themeMechanism} overflow=${capture.horizontalOverflow} nonblank=${capture.png ? capture.png.nonBlank : false} lum=${capture.luminance == null ? 'none' : capture.luminance.toFixed(4)} guardOwn=${capture.guardBlocked} commit=${capture.commitShaSource}${capture.reasons.length ? ` reasons=${capture.reasons.join(',')}` : ''}${capture.gap ? ` gap=${capture.gap}` : ''}`,
        shot: capture.screenshot,
        raw: capture,
      })
    }
    note(`[${scope}] ${captures.filter((c) => c.ok).length}/${captures.length} captures passed; manifest=baseline/manifest.json kind=${screenshotKind} commitSource=${commit.source}`)
    // Own guard counters are collected here; the runner's shared blocked[] is
    // a separate counter and is deliberately not changed by this module.
    note(`[${scope}] guard ownBlocked=${guard.ownBlocked} redirectsRefused=${guard.redirectsRefused} loginPosts=${guard.loginPosts} sharedCounter=blocked sharedValueUnchangedByModule`)
    return captures.every((c) => c.ok)
  } catch (err) {
    record({ scope, name: 'visual baseline runner', ok: false, detail: `reason=${safeCaptureErrorReason(err)}` })
    if (!manifestWritten) {
      try { writeManifest() } catch {}
    }
    return false
  } finally {
    for (const ctx of contexts) await ctx.close().catch(() => {})
  }
}

module.exports = {
  MODE,
  SCHEMA_VERSION,
  CAPTURE_IDENTITY_SCHEMA,
  STAGING_ORIGIN,
  STORAGE_KEY,
  COOKIE_NAME,
  FORBIDDEN_IDS,
  SUPPORT_EMAIL,
  LOGIN_POSTS,
  DEMO_DISPLAY_NAMES,
  PUBLIC_NAME_MARKERS,
  MAX_REDIRECTS,
  VIEWPORTS,
  THEMES,
  PAGE_SPECS,
  EXCLUDED_ROUTES,
  checkRequest,
  isAllowedOrigin,
  isLoopbackOrigin,
  canonicalizePathname,
  isForbiddenLessonPath,
  requiresStagingTarget,
  isFullCommitSha,
  commitShaRequiredForOrigin,
  parseSetCookies,
  validateResolvedRoute,
  redactRouteIds,
  classifyRequest,
  validateRedirectTarget,
  requestWithSafeRedirects,
  navigateSafely,
  safeCaptureErrorReason,
  sanitizeTitle,
  screenFromPath,
  luminanceDirection,
  parseCssRgb,
  compositeRgb,
  relativeLuminance,
  effectiveBackgroundLuminance,
  buildMatrix,
  buildManifest,
  withCommitInfo,
  attachGuardCounts,
  evaluateCapture,
  inspectPng,
  decodePngRgba,
  encodePngForTest,
  screenshotKindForEnv,
  readStagingCommitSha,
  createGuardState,
  installBaselineGuard,
  initThemedContext,
  createLoginDiagnostics,
  noteLoginDiagnostics,
  isStagingOrigin,
  normalizeExpectedLearnerId,
  parseExpectedLearnerIdFromEnv,
  dedicatedLearnerClass,
  buildCaptureIdentity,
  validateCaptureIdentity,
  extractCaptureIdentity,
  evaluateLoginIdentity,
  readUsersMeIdentity,
  isKnownRedirectAbortTransient,
  loginViaRealForm,
  snapshotInPage,
  snapshotPage,
  failureCapture,
  captureReadyInPage,
  waitForCaptureReady,
  buildCapture,
  capturePage,
  discoverVideoAndLesson,
  finalizeCaptures,
  runVisualBaselineCase,
}

// PR gate entrypoint. Legacy post-deploy imports remain backwards compatible.
if (require.main === module) {
  require('./visual-pr-gate.cjs').run({
    mode: process.env.VISUAL_MODE, origin: process.env.VISUAL_ORIGIN,
    expectedSha: process.env.VISUAL_EXPECTED_SHA, output: process.env.VISUAL_OUTPUT_DIR,
    baseline: process.env.VISUAL_BASELINE_DIR, email: process.env.VISUAL_LEARNER_EMAIL,
    password: process.env.VISUAL_LEARNER_PASSWORD,
  }).then(result => { if (result.cells.some(cell => !cell.ok)) process.exitCode = 1 })
    .catch(() => { sanitizer.safeConsole.error('FAIL visual baseline PR gate; inspect configuration and masked artifacts'); process.exitCode = 1 })
}
