// CHI-9 step 1: isolated visual baseline capture. Staging/loopback, GET-only,
// no playback, no progress, no submit beyond the existing test-login form.
// Plain CommonJS; Playwright is supplied by post-deploy-qa.cjs. No new packages.
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const zlib = require('node:zlib')

const MODE = 'visual-baseline'
const SCHEMA_VERSION = 1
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
// Public marketing landing renders a real person's name in this marker. We only
// record that the marker rendered (never the name or the surrounding body text).
const PUBLIC_NAME_MARKERS = ['.guide-note strong']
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
    pageKey: 'signed-out-course-preview', auth: 'signed-out', routeTemplate: '/courses/dmama-haya',
    reason: 'Central safe public course preview (source: pure GET render); host-gated preview may be unavailable.',
    expectedPaths: ['/courses/dmama-haya', '/login', '/auth'],
    alternateGap: 'signed-out-auth-redirect',
    optionalUnavailable: true,
  },
  {
    pageKey: 'signed-out-learn-preview', auth: 'signed-out', routeTemplate: '/learn/preview',
    reason: 'Signed-out preview probe: requirePrivatePreview()/learnerSession() can redirect to login; record the original gap and actual screen explicitly.',
    expectedPaths: ['/learn/preview', '/login', '/auth'],
    alternateGap: 'signed-out-auth-redirect',
    optionalUnavailable: true,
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
    expectedPaths: ['/learn/{id}', '/learn/{id}?lesson={id}'],
    requiresLessonDiscovery: true,
  },
  {
    pageKey: 'signed-in-account', auth: 'signed-in', routeTemplate: '/account',
    reason: 'Read-only account screen; a displayed name must be the exact synthetic Demo learner (no real learner data).',
    expectedPaths: ['/account'],
    requiresDemoViewerName: true,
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
    pageKey: 'signed-in-preview-overview', auth: 'signed-in', routeTemplate: '/learn/preview/dmama-haya',
    reason: 'Central safe signed-in preview overview (source: pure GET render); host-gated preview may be unavailable.',
    expectedPaths: ['/learn/preview/dmama-haya'],
    optionalUnavailable: true,
  },
]

const EXCLUDED_ROUTES = [
  { routeTemplate: '/login/test', reason: 'Duplicate test-login entry; baseline logs in only through the real /login form.' },
  { routeTemplate: '/courses/masa-banishima/screening/stop', reason: 'Conditional post-screening result/redirect; not a baseline GET screen.' },
  { routeTemplate: '/courses/masa-banishima/welcome', reason: 'Post-registration duplicate screen; no registration in this baseline.' },
  { routeTemplate: '/courses/[slug]/interest', reason: 'Dynamic course-specific form with a POST submit path; outside a read-only baseline.' },
  { routeTemplate: '/learn/[courseId]/survey', reason: 'Date-gated form and survey submit path; no survey writes in this baseline.' },
  { routeTemplate: '/learn/[courseId]/[lessonId]', reason: 'Generic text lesson page needs a discovered lesson id and exposes protected media; baseline covers the discovered video lesson query only.' },
  { routeTemplate: '/learn/preview (signed-in)', reason: 'Signed-out auth probe only; signed-in preview is covered by /learn/preview/dmama-haya.' },
  { routeTemplate: '/learn/preview/dmama-haya?step=lesson', reason: 'Alternate step branch of the captured overview; no separate baseline page.' },
  { routeTemplate: '/admin (dashboard)', reason: 'Needs an admin test account, decision for Kody/Aharon; see the single non-failing N/A gap in the manifest.' },
]

const ADMIN_GAP = {
  pageKey: 'admin-dashboard',
  status: 'N/A',
  na: true,
  fails: false,
  reason: 'needs an admin test account, decision for Kody/Aharon',
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
function classifyRequest({ url, method, baseOrigin, allowedPosts = LOGIN_POSTS }) {
  let parsed
  try { parsed = new URL(String(url == null ? '' : url)) } catch { return 'invalid-url' }
  if (parsed.username || parsed.password) return 'credentials'
  if (parsed.origin !== baseOrigin) return 'off-origin'
  const canonical = canonicalizePathname(parsed.pathname)
  if (canonical === null) return 'ambiguous-path'
  if (isForbiddenLessonPath(canonical)) return 'forbidden-course'
  const verb = String(method == null ? 'GET' : method).toUpperCase()
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return null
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
    let response
    try {
      response = await requestContext.get(current, { timeout, maxRedirects: 0 })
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
  const codes = new Set(['navigation-refused', 'redirect-chain-too-long', 'unresolved-template', 'unresolved-login-form'])
  if (err && typeof err === 'object') {
    const code = String(err.code || '')
    if (codes.has(code)) return `capture-error:${code}`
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
          requiresDemoViewerName: spec.requiresDemoViewerName === true,
          isAdmin: spec.isAdmin === true,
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
  screenshotKind = 'fullPage',
  captures = [],
  gaps = [],
} = {}) {
  const copy = (value) => value == null ? null : JSON.parse(JSON.stringify(value))
  return {
    schemaVersion: SCHEMA_VERSION,
    timestamp: String(timestamp),
    stagingCommitSha: stagingCommitSha == null ? null : String(stagingCommitSha),
    commitShaSource: String(commitShaSource),
    screenshotKind: String(screenshotKind),
    pages: buildMatrix(),
    gaps: [copy(ADMIN_GAP), ...(Array.isArray(gaps) ? gaps.map(copy) : [])],
    exclusions: EXCLUDED_ROUTES.map((entry) => ({ routeTemplate: entry.routeTemplate, reason: entry.reason })),
    captures: Array.isArray(captures) ? captures.map(copy) : [],
  }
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
  if (adminScreen !== undefined) {
    const denialStatus = status === 401 || status === 403
    if (!denialStatus && adminScreen !== 'access-denied' && adminScreen !== 'login') reasons.push('admin-screen-unknown')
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

function inspectPng(buffer) {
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
    if (y % rowStep === 0) {
      for (let x = 0; x < header.width; x += colStep) {
        const at = x * channels
        let key = `${current[at]},${current[at + 1]},${current[at + 2]}`
        if (channels === 4 || channels === 2) key += `,${current[at + 3]}`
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

/** Test-only encoder for synthetic PNG fixtures; no dependency and no browser. */
function encodePngForTest({ width = 2, height = 2, colorType = 2, colorAt, filterType = 0 } = {}) {
  const channels = colorType === 6 ? 4 : 3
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

async function readStagingCommitSha(ctx, baseUrl, baseOrigin) {
  const fromEnv = String(process.env.STAGING_COMMIT_SHA || '').trim()
  if (fromEnv) return { sha: fromEnv.slice(0, 100), source: 'env' }
  try {
    // Health GET must never auto-follow a redirect; the helper validates every hop.
    const resolved = await requestWithSafeRedirects(ctx.request, baseUrl + '/api/health', baseOrigin)
    if (resolved.ok && resolved.response && resolved.response.ok()) {
      const body = await resolved.response.json()
      const candidate = body && (body.commitSha || body.commit || body.sha || body.gitCommit || body.buildCommit)
      if (typeof candidate === 'string' && candidate.trim()) return { sha: candidate.trim().slice(0, 100), source: 'health' }
    }
  } catch {}
  return { sha: null, source: 'unavailable' }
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

async function installBaselineGuard(ctx, scope, baseOrigin, note) {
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
      note(`[${scope}] guard blocked invalid-url`)
      return route.abort()
    }
    const method = String(req.method() || 'GET').toUpperCase()
    const reason = classifyRequest({ url: url.href, method, baseOrigin })
    if (reason) {
      note(`[${scope}] guard blocked ${reason} ${redactRouteIds(url.href)}`)
      return route.abort()
    }
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 30000 })
      const status = Number(response.status()) || 0
      // Categorical refusal: GET and login POST alike. The login form posts JSON
      // to /api/users/login (or /auth/test-login) and both routes answer 200, so
      // no expected capture needs a browser redirect. Fail safely instead of
      // handing an unchecked chain back to the browser.
      if (status >= 300 && status < 400) {
        note(`[${scope}] guard blocked redirect-not-forwarded ${redactRouteIds(url.href)}`)
        return route.abort()
      }
      return route.fulfill({ response })
    } catch {
      // Typed abort only; never log a raw error or response body.
      return route.abort()
    }
  })
}

async function initThemedContext(browser, vp, theme, baseUrl, baseOrigin, scope, installNetworkGuard, note, q2b) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    locale: 'he-IL',
    colorScheme: theme,
    isMobile: vp.isMobile,
    hasTouch: vp.hasTouch,
    serviceWorkers: 'block',
  })
  try {
    await installNetworkGuard(ctx, scope)
    await ctx.addInitScript((choice) => {
      try { window.localStorage.setItem('tdspace-preview-theme', choice) } catch {}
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
    await installBaselineGuard(ctx, scope, baseOrigin, note)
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

async function loginViaRealForm(page, requestContext, baseUrl, baseOrigin, email, password, scope, note) {
  await navigateSafely(page, requestContext, baseUrl + '/login?next=/learn', baseOrigin, scope, note)
  await page.waitForLoadState('networkidle').catch(() => {})
  // The login page renders the Google form before the password form when Google
  // is configured. Scope every interaction to the exact form owning the password
  // input; never fill or click the first page-wide email input or submit button.
  const form = page.locator('form:has(input[type=password], input[name=password])')
  const formCount = await form.count()
  if (formCount !== 1) {
    const err = new Error('login form is not unique')
    err.code = 'unresolved-login-form'
    throw err
  }
  await form.locator('input[name=email], input[type=email]').fill(email)
  await form.locator('input[type=password], input[name=password]').fill(password)
  await form.locator('button[type=submit]').click()
  await page.waitForURL((url) => new URL(url).pathname.startsWith('/learn'), { timeout: 90000 })
  await page.waitForLoadState('networkidle').catch(() => {})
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
    const designColors = []
    const designSelector = 'body, main, header, footer, section, article, h1, h2, p, button, a[href], [role="button"]'
    for (const el of Array.from(document.querySelectorAll(designSelector))) {
      if (!visible(el)) continue
      const s = style(el)
      designColors.push({
        tag: el.tagName.toLowerCase(),
        foreground: String(s.color || ''),
        background: String(s.backgroundColor || ''),
        border: String(s.borderTopColor || ''),
      })
      if (designColors.length >= 40) break
    }
    const cookiePart = String(document.cookie || '').split(';').map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + '='))
    let stored = null
    try { stored = window.localStorage.getItem(storageKey) } catch {}
    const applied = root.hasAttribute('data-dark') && !root.hasAttribute('data-light') ? 'dark'
      : root.hasAttribute('data-light') && !root.hasAttribute('data-dark') ? 'light' : 'none'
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
    // Public-name preflight: record only whether the marker rendered, never its
    // text or the surrounding marketing body. Any known public-name marker stops
    // the screenshot; the UI is never masked, hidden or altered.
    const publicNameRendered = (Array.isArray(nameMarkers) ? nameMarkers : []).some((selector) =>
      Array.from(document.querySelectorAll(selector)).some((el) =>
        visible(el) && String(el.textContent || '').trim().length > 0))
    const bodyStyle = style(body)
    const denied = Array.from(document.querySelectorAll('h1, p')).some((el) =>
      el.children.length === 0 && visible(el) && (el.textContent || '').includes('אין לך הרשאת ניהול'))
    const loginForm = !!document.querySelector('input[name=email], input[type=password]')
    return {
      finalUrl: window.location.href,
      title: document.title || '',
      applied,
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
      adminScreen: denied ? 'access-denied' : loginForm ? 'login' : 'unknown',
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
    width: entry.width,
    height: entry.height,
    adminScreen: 'unknown',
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

async function buildCapture({ page, response, entry, expectedEmail, outDir, screenshotKind, consoleErrorCount, q2b, screenshotBytes = null }) {
  const snap = await snapshotPage(page, { expectedEmail })
  const preReasons = []
  if (snap.pii.unexpectedEmails > 0) preReasons.push('unexpected-email-rendered')
  if (snap.pii.publicNameRendered) preReasons.push('personal-name-rendered')
  if (entry.requiresDemoViewerName && snap.identity.nameDisplayed && !snap.identity.matches) {
    preReasons.push('demo-viewer-name-mismatch')
  }
  // Function scope: the report's screenshot field needs this even when the
  // screenshot preflight refuses capture (screenshot stays null in that case).
  const fileName = `${entry.pageKey}-${entry.width}-${entry.theme}.png`
  const relative = path.posix.join(OUTPUT_DIRNAME, fileName)
  let png = null
  if (!preReasons.length) {
    const absolute = path.join(outDir, OUTPUT_DIRNAME, fileName)
    let bytes = screenshotBytes
    if (!Buffer.isBuffer(bytes)) {
      await page.screenshot({ path: absolute, fullPage: screenshotKind === 'fullPage' })
      bytes = fs.readFileSync(absolute)
    }
    const decoded = inspectPng(bytes)
    png = {
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      width: decoded.width,
      height: decoded.height,
      distinctColors: decoded.distinctColors,
      sampleCount: decoded.sampleCount,
      ok: decoded.ok,
      nonBlank: decoded.nonBlank,
      decodeReason: decoded.reason || null,
    }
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
    colorScheme: snap.colorScheme,
    storedTheme: snap.stored,
    cookieTheme: snap.cookie,
    adminScreen: snap.adminScreen,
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
    luminance: effectiveBackgroundLuminance(snap.backgroundChain),
    luminanceDirection: null,
    discoveredVideo: entry.requiresVideoDiscovery || entry.requiresLessonDiscovery
      ? (discovered && /^\d+$/.test(String(discovered.id)) ? { source: discovered.source, forbidden: isForbiddenLessonPath(`/learn/${discovered.id}`) } : null)
      : undefined,
    preReasons,
    ok: false,
    reasons: [],
    gap: null,
  }
}

async function capturePage({ ctx, entry, baseUrl, baseOrigin, expectedEmail, outDir, screenshotKind, note, scope, screenshotBytes = null }) {
  const page = await ctx.newPage()
  const consoleErrorCount = attachConsoleCount(page)
  try {
    const target = entry.navigateUrl || baseUrl + entry.routeTemplate
    if (/\{[^{}]+\}/.test(target)) {
      const err = new Error('unresolved route template')
      err.code = 'unresolved-template'
      throw err
    }
    const response = await navigateSafely(page, ctx.request, target, baseOrigin, scope, note)
    await page.waitForLoadState('networkidle').catch(() => {})
    return await buildCapture({
      page, response, entry, expectedEmail, outDir, screenshotKind, consoleErrorCount,
      q2b: require('./q2-focus-rings.cjs'), note, screenshotBytes,
    })
  } catch (err) {
    return failureCapture(entry, safeCaptureErrorReason(err))
  } finally {
    await page.close().catch(() => {})
  }
}

async function discoverVideoAndLesson(ctx, entry, baseUrl, baseOrigin, expectedEmail, outDir, screenshotKind, note, scope, screenshotBytes = null) {
  const page = await ctx.newPage()
  const consoleErrorCount = attachConsoleCount(page)
  try {
    // Discover on the actual library page; never navigate a literal /learn/{id}.
    await navigateSafely(page, ctx.request, new URL('/learn', baseOrigin).href, baseOrigin, scope, note)
    await page.waitForLoadState('networkidle').catch(() => {})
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
    await page.waitForLoadState('networkidle').catch(() => {})
    const deadline = Date.now() + REWRITE_TIMEOUT_MS
    let lesson = null
    while (Date.now() < deadline) {
      const current = new URL(page.url()).searchParams.get('lesson')
      if (current && /^\d+$/.test(current)) { lesson = current; break }
      await page.waitForTimeout(200)
    }
    const capture = await buildCapture({
      page, response, entry, expectedEmail, outDir, screenshotKind, consoleErrorCount, q2b, screenshotBytes,
    })
    capture.discoveredVideo = { source: picked.source, forbidden: false }
    return { capture, videoId: picked.id, lesson }
  } catch (err) {
    return { capture: failureCapture(entry, safeCaptureErrorReason(err)), videoId: null, lesson: null }
  } finally {
    await page.close().catch(() => {})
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
      adminScreen: spec.isAdmin ? (capture.adminScreen || 'unknown') : undefined,
      optionalUnavailable: spec.optionalUnavailable,
      alternateGap: spec.alternateGap,
    })
    const preserved = Array.isArray(capture.preReasons) ? [...capture.preReasons] : []
    const preflightGap = preserved.find((reason) => reason === 'personal-name-rendered' || reason === 'unexpected-email-rendered')
    capture.reasons = [...preserved, ...evaluated.reasons]
    // Original failure reasons survive finalization; preflight and navigation
    // failures get an explicit failing gap instead of being silently replaced.
    capture.gap = preflightGap || (capture.status === null && preserved.length ? preserved[0] : evaluated.gap)
    capture.ok = capture.reasons.length === 0
    delete capture.preReasons
    delete capture.discoveredVideo
  }
}

/**
 * Isolated visual baseline case. Every context is closed in finally; the runner
 * closes the browser and writes qa-report.json/qa-log.txt after this returns.
 */
async function runVisualBaselineCase({ browser, installNetworkGuard, record, note, redact, baseUrl, outDir, target, email, password }) {
  const scope = MODE
  const contexts = []
  const captures = []
  const gaps = []
  let baseOrigin = null
  let screenshotKind = screenshotKindForEnv()
  let commit = { sha: null, source: 'unavailable' }
  let manifestWritten = false

  const writeManifest = () => {
    fs.mkdirSync(path.join(outDir, OUTPUT_DIRNAME), { recursive: true })
    fs.writeFileSync(path.join(outDir, OUTPUT_DIRNAME, 'manifest.json'), JSON.stringify(buildManifest({
      timestamp: new Date().toISOString(),
      stagingCommitSha: commit.sha,
      commitShaSource: commit.source,
      screenshotKind,
      captures,
      gaps,
    }), null, 2))
    manifestWritten = true
  }

  try {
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
    const firstCtx = await browser.newContext({ serviceWorkers: 'block' })
    contexts.push(firstCtx)
    commit = await readStagingCommitSha(firstCtx, baseUrl, baseOrigin)

    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        const tag = `${vp.width}-${theme}`
        // Signed-out context: no login, capture every public screen.
        const signedOutScope = `${scope}:signed-out:${tag}`
        const outCtx = await initThemedContext(browser, vp, theme, baseUrl, baseOrigin, signedOutScope, installNetworkGuard, note, q2b)
        contexts.push(outCtx)
        try {
          for (const entry of buildMatrix().filter((item) => item.auth === 'signed-out' && item.width === vp.width && item.theme === theme)) {
            captures.push(await capturePage({ ctx: outCtx, entry, baseUrl, baseOrigin, expectedEmail: email, outDir, screenshotKind, note, scope: signedOutScope }))
          }
        } catch (err) {
          record({ scope, name: `signed-out pass ${tag}`, ok: false, detail: `reason=${safeCaptureErrorReason(err)}` })
        } finally {
          await outCtx.close().catch(() => {})
        }

        // Signed-in context: one real form login per themed context, then GET-only pages.
        const inScope = `${scope}:signed-in:${tag}`
        const inCtx = await initThemedContext(browser, vp, theme, baseUrl, baseOrigin, inScope, installNetworkGuard, note, q2b)
        contexts.push(inCtx)
        try {
          const loginPage = await inCtx.newPage()
          try {
            await loginViaRealForm(loginPage, inCtx.request, baseUrl, baseOrigin, email, password, inScope, note)
          } finally {
            await loginPage.close().catch(() => {})
          }
          let videoId = null
          let lesson = null
          for (const entry of buildMatrix().filter((item) => item.auth === 'signed-in' && item.width === vp.width && item.theme === theme)) {
            if (entry.requiresVideoDiscovery) {
              const result = await discoverVideoAndLesson(inCtx, entry, baseUrl, baseOrigin, email, outDir, screenshotKind, note, inScope)
              captures.push(result.capture)
              videoId = result.videoId
              lesson = result.lesson
              if (!videoId) gaps.push({ pageKey: entry.pageKey, width: entry.width, theme: entry.theme, na: true, fails: true, reason: 'no-video-course-discovered' })
              if (!lesson) gaps.push({ pageKey: entry.pageKey, width: entry.width, theme: entry.theme, na: true, fails: true, reason: 'no-lesson-discovered' })
              continue
            }
            if (entry.requiresLessonDiscovery) {
              if (!videoId || !lesson) {
                captures.push(failureCapture(entry, videoId ? 'no-lesson-discovered' : 'no-video-course-discovered'))
                gaps.push({ pageKey: entry.pageKey, width: entry.width, theme: entry.theme, na: true, fails: true, reason: videoId ? 'no-lesson-discovered' : 'no-video-course-discovered' })
              } else {
                // Keep the serialized route a redacted template; the resolved ids
                // exist only in navigateUrl and are never written to metadata.
                captures.push(await capturePage({
                  ctx: inCtx,
                  entry: { ...entry, routeTemplate: '/learn/{id}?lesson={id}', navigateUrl: `${baseOrigin}/learn/${videoId}?lesson=${lesson}` },
                  baseUrl, baseOrigin, expectedEmail: email, outDir, screenshotKind, note, scope: inScope,
                }))
              }
              continue
            }
            captures.push(await capturePage({ ctx: inCtx, entry, baseUrl, baseOrigin, expectedEmail: email, outDir, screenshotKind, note, scope: inScope }))
          }
        } catch (err) {
          record({ scope, name: `signed-in pass ${tag}`, ok: false, detail: `reason=${safeCaptureErrorReason(err)}` })
          for (const entry of buildMatrix().filter((item) => item.auth === 'signed-in' && item.width === vp.width && item.theme === theme)) {
            if (!captures.some((c) => c.pageKey === entry.pageKey && c.width === entry.width && c.requestedTheme === entry.theme)) {
              captures.push(failureCapture(entry, 'signed-in-pass-error'))
            }
          }
        } finally {
          await inCtx.close().catch(() => {})
        }
      }
    }

    finalizeCaptures(captures)
    for (const capture of captures) {
      if (capture.gap) gaps.push({
        pageKey: capture.pageKey, width: capture.width, theme: capture.requestedTheme,
        fails: !capture.ok,
        na: capture.gap.startsWith('unavailable-page'),
        reason: capture.gap,
      })
    }
    writeManifest()
    for (const capture of captures) {
      record({
        scope,
        name: `${capture.pageKey} ${capture.width}-${capture.requestedTheme}`,
        ok: capture.ok,
        detail: `status=${capture.status} requested=${capture.requestedPath} final=${capture.finalPath} theme=${capture.requestedTheme}/${capture.appliedTheme} overflow=${capture.horizontalOverflow} nonblank=${capture.png ? capture.png.nonBlank : false} lum=${capture.luminance == null ? 'none' : capture.luminance.toFixed(4)}${capture.reasons.length ? ` reasons=${capture.reasons.join(',')}` : ''}${capture.gap ? ` gap=${capture.gap}` : ''}`,
        shot: capture.screenshot,
        raw: capture,
      })
    }
    note(`[${scope}] ${captures.filter((c) => c.ok).length}/${captures.length} captures passed; manifest=baseline/manifest.json kind=${screenshotKind} commitSource=${commit.source}`)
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
  ADMIN_GAP,
  checkRequest,
  isAllowedOrigin,
  isLoopbackOrigin,
  canonicalizePathname,
  isForbiddenLessonPath,
  requiresStagingTarget,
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
  evaluateCapture,
  inspectPng,
  encodePngForTest,
  screenshotKindForEnv,
  readStagingCommitSha,
  installBaselineGuard,
  initThemedContext,
  loginViaRealForm,
  snapshotInPage,
  snapshotPage,
  failureCapture,
  buildCapture,
  capturePage,
  discoverVideoAndLesson,
  finalizeCaptures,
  runVisualBaselineCase,
}
