import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import test, { after } from 'node:test'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const fs = require('node:fs')
const vb = require('../ops/qa/visual-baseline.cjs')
const q2b = require('../ops/qa/q2-focus-rings.cjs')
const testOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-baseline-test-'))
fs.mkdirSync(path.join(testOutDir, 'baseline'))
after(() => fs.rmSync(testOutDir, { recursive: true, force: true }))

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

test('visual baseline matrix covers every page spec at both viewports and both themes', () => {
  const matrix = vb.buildMatrix()
  assert.equal(matrix.length, vb.PAGE_SPECS.length * 4)
  assert.equal(new Set(matrix.map((entry) => entry.pageKey)).size, vb.PAGE_SPECS.length)
  for (const entry of matrix) {
    assert.ok(entry.reason, `missing reason for ${entry.pageKey}`)
    assert.ok(['signed-in', 'signed-out', 'admin'].includes(entry.auth))
    assert.ok(entry.width === 390 || entry.width === 1280)
    assert.equal(entry.height, entry.width === 390 ? 844 : 800)
    assert.ok(entry.theme === 'light' || entry.theme === 'dark')
    assert.equal(entry.isMobile, entry.width === 390)
    assert.equal(entry.hasTouch, entry.width === 390)
    assert.ok(Array.isArray(entry.expectedPaths) && entry.expectedPaths.length > 0)
    assert.ok(!/17530|17532/.test(entry.routeTemplate))
  }
  for (const auth of ['signed-in', 'signed-out']) {
    const expected = vb.PAGE_SPECS.filter((spec) => spec.auth === auth).length * 4
    assert.equal(matrix.filter((entry) => entry.auth === auth).length, expected)
  }
  const keys = new Set(matrix.map((entry) => entry.pageKey))
  for (const key of [
    'signed-out-home', 'signed-out-login', 'signed-out-landing', 'signed-out-consent',
    'signed-out-screening',
    'signed-in-learn', 'signed-in-video-course', 'signed-in-video-lesson', 'signed-in-account',
    'signed-in-purchase-thanks', 'signed-in-admin-access',
  ]) assert.ok(keys.has(key), `missing page ${key}`)
})

test('redactRouteIds removes numeric and UUID ids, lesson values, other queries and hashes', () => {
  assert.equal(vb.redactRouteIds('/learn/123?lesson=456#survey-comparison'), '/learn/{id}?lesson={id}')
  assert.equal(
    vb.redactRouteIds('https://course-hub-private-preview.onrender.com/learn/550e8400-e29b-41d4-a716-446655440000?lesson=99&next=foo#z'),
    '/learn/{id}?lesson={id}',
  )
  assert.equal(vb.redactRouteIds('/learn/17530/17532'), '/learn/{id}/{id}')
  // Encoded numeric ids are decoded once before redaction, never emitted raw.
  assert.equal(vb.redactRouteIds('/learn/%31%37%35%33%30'), '/learn/{id}')
  assert.equal(vb.redactRouteIds('https://course-hub-private-preview.onrender.com/learn/%31%37%35%33%30?lesson=456'), '/learn/{id}?lesson={id}')
  assert.equal(vb.redactRouteIds('/learn/%31%37%35%33%30%2F99'), '[redacted]')
  assert.equal(vb.redactRouteIds('/learn/%31%37%35%33%30%5C99'), '[redacted]')
  assert.equal(vb.redactRouteIds('/learn/%2531%2537%2535%2533%2530'), '[redacted]')
  assert.equal(vb.redactRouteIds('/learn/%ZZ'), '[redacted]')
  assert.equal(vb.redactRouteIds('/login?next=%2Flearn'), '/login')
  assert.equal(vb.redactRouteIds('/courses/masa-banishima/consent'), '/courses/masa-banishima/consent')
  assert.equal(vb.redactRouteIds('/learn/preview/dmama-haya'), '/learn/preview/dmama-haya')
  assert.ok(!vb.redactRouteIds('https://gameofcreation.tech/account').includes('gameofcreation'))
  assert.equal(vb.redactRouteIds(''), '[redacted]')
})

test('luminanceDirection handles both orders, inversion failures and equality', () => {
  assert.equal(vb.luminanceDirection(0.9, 0.1), 'light-gt-dark')
  assert.equal(vb.luminanceDirection(0.1, 0.9), 'dark-gt-light')
  assert.equal(vb.luminanceDirection(0.5, 0.5), 'equal')
  assert.equal(vb.luminanceDirection(Number.NaN, 0.5), 'invalid')
  const light = vb.effectiveBackgroundLuminance(['rgb(240, 236, 226)', 'rgba(255,255,255,1)'])
  const dark = vb.effectiveBackgroundLuminance(['rgb(16, 27, 24)', 'rgba(0,0,0,1)'])
  assert.equal(vb.luminanceDirection(light, dark), 'light-gt-dark')
  assert.equal(vb.luminanceDirection(dark, light), 'dark-gt-light')
  assert.equal(vb.effectiveBackgroundLuminance([]), null)
})

test('buildManifest has the required schema, no implicit admin gap and no input mutation', () => {
  const captures = [{ pageKey: 'x', reasons: [], nested: { a: 1 } }]
  const gaps = [{ pageKey: 'x', fails: true, reason: 'unavailable-page' }]
  deepFreeze(captures)
  deepFreeze(gaps)
  const fullSha = 'd7ebe15a2b5d00ddaa25149117e9d9cc6232f402'
  const manifest = vb.buildManifest({
    timestamp: '2026-12-08T00:00:00.000Z',
    stagingCommitSha: fullSha,
    commitShaSource: 'env',
    commitShaRequired: true,
    commitShaOk: true,
    screenshotKind: 'viewport',
    captures,
    gaps,
    guard: { ownBlocked: 3, redirectsRefused: 1, loginPosts: 4, sharedCounter: 'blocked', sharedValueInRunner: null },
  })
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.timestamp, '2026-12-08T00:00:00.000Z')
  assert.equal(manifest.stagingCommitSha, fullSha)
  assert.equal(manifest.commitShaSource, 'env')
  assert.equal(manifest.commitShaRequired, true)
  assert.equal(manifest.commitShaOk, true)
  assert.equal(manifest.guard.ownBlocked, 3)
  assert.equal(manifest.guard.sharedCounter, 'blocked')
  assert.equal(manifest.screenshotKind, 'viewport')
  assert.equal(manifest.pages.length, vb.PAGE_SPECS.length * 4)
  assert.equal(manifest.gaps.filter((gap) => gap.na === true).length, 0)
  assert.equal(manifest.gaps[0].fails, true)
  assert.notEqual(manifest.captures[0], captures[0])
  assert.equal(manifest.captures[0].pageKey, 'x')
  assert.equal(captures[0].nested.a, 1)
  assert.ok(manifest.exclusions.length >= 8)
  assert.ok(manifest.exclusions.some((entry) => entry.routeTemplate === '/login/test'))
})

test('origin refusal rejects prod, lookalikes, credentials, paths, queries and hashes', () => {
  assert.ok(vb.isAllowedOrigin('https://course-hub-private-preview.onrender.com'))
  assert.ok(vb.isAllowedOrigin('http://localhost:8866'))
  assert.ok(vb.isAllowedOrigin('http://127.0.0.1'))
  assert.ok(vb.checkRequest({ target: 'staging', baseUrl: 'http://[::1]:3000' }).ok)
  assert.ok(!vb.isAllowedOrigin('https://gameofcreation.tech'))
  assert.ok(!vb.isAllowedOrigin('https://course-hub-private-preview.onrender.com.evil.example'))
  assert.ok(!vb.isAllowedOrigin('http://course-hub-private-preview.onrender.com'))
  assert.ok(!vb.isAllowedOrigin('https://user:pass@course-hub-private-preview.onrender.com'))
  assert.ok(!vb.isAllowedOrigin('https://course-hub-private-preview.onrender.com/path'))
  assert.ok(!vb.isAllowedOrigin('https://course-hub-private-preview.onrender.com/?x=1'))
  assert.ok(!vb.isAllowedOrigin('https://course-hub-private-preview.onrender.com/#x'))
  assert.ok(!vb.isAllowedOrigin('not a url'))
  assert.ok(!vb.isAllowedOrigin('ws://localhost:3000'))
  assert.ok(!vb.checkRequest({ target: 'prod', baseUrl: 'https://course-hub-private-preview.onrender.com' }).ok)
  assert.ok(!vb.checkRequest({ target: 'staging', baseUrl: 'https://gameofcreation.tech' }).ok)
  assert.ok(vb.requiresStagingTarget('staging'))
  assert.ok(!vb.requiresStagingTarget('prod'))
})

test('path canonicalization refuses ambiguous encoding before policy checks and redaction', () => {
  const origin = 'https://course-hub-private-preview.onrender.com'
  assert.equal(vb.canonicalizePathname('/learn/17530'), '/learn/17530')
  assert.equal(vb.canonicalizePathname('/learn/%31%37%35%33%30'), '/learn/17530')
  assert.equal(vb.canonicalizePathname('/learn/ma%73a-banishima'), '/learn/masa-banishima')
  for (const encoded of [
    '/learn/%2F17530', '/learn/%5C17530', '/learn\\17530',
    '/learn/%2531%2537%2535%2533%2530', '/learn/%31%37%35%33%30%2F99',
    '/learn/%31%37%35%33%30%5C99', '/learn/%ZZ', '/learn/%3F17530',
  ]) assert.equal(vb.canonicalizePathname(encoded), null, encoded)

  assert.equal(vb.isForbiddenLessonPath('/learn/%31%37%35%33%30'), true)
  assert.equal(vb.isForbiddenLessonPath('/learn/%31%37%35%33%30/sub'), true)
  assert.equal(vb.isForbiddenLessonPath('/learn/%2531%2537%2535%2533%2530'), true)
  assert.equal(vb.isForbiddenLessonPath('/learn/17531'), false)
  assert.equal(vb.classifyRequest({ url: `${origin}/learn/%31%37%35%33%30`, method: 'GET', baseOrigin: origin }), 'forbidden-course')
  assert.equal(vb.classifyRequest({ url: `${origin}/learn/%31%37%35%33%30/sub`, method: 'POST', baseOrigin: origin }), 'forbidden-course')
  for (const encoded of ['%2F17530', '%5C17530', '%2531%2537%2535%2533%2530', '%ZZ']) {
    assert.equal(vb.classifyRequest({ url: `${origin}/learn/${encoded}`, method: 'GET', baseOrigin: origin }), 'ambiguous-path', encoded)
  }
  assert.equal(vb.classifyRequest({ url: `${origin}/learn/ma%73a-banishima`, method: 'GET', baseOrigin: origin }), null)
  assert.equal(vb.validateRedirectTarget({ location: '/learn/%31%37%35%33%30', fromUrl: `${origin}/x`, baseOrigin: origin }).reason, 'redirect-forbidden-course')
  assert.equal(vb.validateRedirectTarget({ location: '/learn/%2F17530', fromUrl: `${origin}/x`, baseOrigin: origin }).reason, 'redirect-ambiguous-path')
})

test('inspectPng reads real pixels: blank, multi-colour, RGBA and all PNG filters', () => {
  const blank = vb.inspectPng(vb.encodePngForTest({ width: 3, height: 3, colorAt: () => [0, 0, 0] }))
  assert.equal(blank.ok, true)
  assert.equal(blank.nonBlank, false)
  assert.equal(blank.distinctColors, 1)
  const multi = vb.inspectPng(vb.encodePngForTest({
    width: 3, height: 3, colorType: 6,
    colorAt: (x, y) => (x === 0 && y === 0 ? [255, 0, 0, 255] : [0, 0, 0, 255]),
  }))
  assert.equal(multi.ok, true)
  assert.equal(multi.nonBlank, true)
  assert.ok(multi.distinctColors >= 2)
  assert.ok(multi.sampleCount > 1)
  for (const filterType of [0, 1, 2, 3, 4]) {
    const decoded = vb.inspectPng(vb.encodePngForTest({
      width: 4, height: 3, colorType: 2, filterType,
      colorAt: (x, y) => (y === 1 ? [10, 200, 30] : [250, 250, 250]),
    }))
    assert.equal(decoded.ok, true, `filter ${filterType} decode failed`)
    assert.equal(decoded.nonBlank, true, `filter ${filterType} lost pixels`)
  }
  const broken = vb.inspectPng(Buffer.from('not a png'))
  assert.equal(broken.ok, false)
  assert.equal(broken.nonBlank, false)
})

test('inspectPng handles grayscale and gray+alpha by actual channel count (no neighbor-byte bleed)', () => {
  // Uniform grayscale (colorType 0, 1 channel) must be detected as blank/single-color.
  const grayUniform = vb.inspectPng(vb.encodePngForTest({
    width: 4, height: 4, colorType: 0,
    colorAt: () => [128],
  }))
  assert.equal(grayUniform.ok, true)
  assert.equal(grayUniform.nonBlank, false)
  assert.equal(grayUniform.distinctColors, 1)

  // Multicolor grayscale must be detected as non-blank.
  const grayMulti = vb.inspectPng(vb.encodePngForTest({
    width: 4, height: 4, colorType: 0,
    colorAt: (x, y) => (x === 0 && y === 0 ? [0] : [255]),
  }))
  assert.equal(grayMulti.ok, true)
  assert.equal(grayMulti.nonBlank, true)
  assert.ok(grayMulti.distinctColors >= 2)

  // Uniform gray+alpha (colorType 4, 2 channels) must be detected as blank/single-color.
  const grayAlphaUniform = vb.inspectPng(vb.encodePngForTest({
    width: 4, height: 4, colorType: 4,
    colorAt: () => [128, 255],
  }))
  assert.equal(grayAlphaUniform.ok, true)
  assert.equal(grayAlphaUniform.nonBlank, false)
  assert.equal(grayAlphaUniform.distinctColors, 1)

  // Multicolor gray+alpha must be detected as non-blank.
  const grayAlphaMulti = vb.inspectPng(vb.encodePngForTest({
    width: 4, height: 4, colorType: 4,
    colorAt: (x, y) => (x === 0 && y === 0 ? [0, 255] : [255, 255]),
  }))
  assert.equal(grayAlphaMulti.ok, true)
  assert.equal(grayAlphaMulti.nonBlank, true)
  assert.ok(grayAlphaMulti.distinctColors >= 2)

  // Fully transparent RGBA with varying stored RGB is visually blank (alpha 0 normalised).
  const transparentRgbaVarying = vb.inspectPng(vb.encodePngForTest({
    width: 4, height: 4, colorType: 6,
    colorAt: (x, y) => [x * 60, y * 60, (x + y) * 30, 0],
  }))
  assert.equal(transparentRgbaVarying.ok, true)
  assert.equal(transparentRgbaVarying.nonBlank, false)
  assert.equal(transparentRgbaVarying.distinctColors, 1)

  // Fully transparent gray+alpha with varying stored gray is visually blank.
  const transparentGrayAlphaVarying = vb.inspectPng(vb.encodePngForTest({
    width: 4, height: 4, colorType: 4,
    colorAt: (x, y) => [(x + y * 4) * 16, 0],
  }))
  assert.equal(transparentGrayAlphaVarying.ok, true)
  assert.equal(transparentGrayAlphaVarying.nonBlank, false)
  assert.equal(transparentGrayAlphaVarying.distinctColors, 1)
})

test('evaluateCapture rejects inverted luminance, blank PNG, 5xx, wrong route and theme drift', () => {
  const good = {
    status: 200,
    finalPath: '/login',
    requestedPath: '/login',
    expectedPaths: ['/login'],
    appliedTheme: 'light',
    requestedTheme: 'light',
    storedTheme: 'light',
    cookieTheme: 'light',
    horizontalOverflow: false,
    png: { ok: true, nonBlank: true },
    luminanceDirectionValue: 'light-gt-dark',
    adminScreen: undefined,
    optionalUnavailable: false,
    alternateGap: null,
  }
  assert.equal(vb.evaluateCapture(good).ok, true)
  assert.ok(vb.evaluateCapture({ ...good, luminanceDirectionValue: 'dark-gt-light' }).reasons.includes('luminance-direction'))
  assert.ok(vb.evaluateCapture({ ...good, luminanceDirectionValue: null }).reasons.includes('missing-pair'))
  assert.ok(vb.evaluateCapture({ ...good, png: { ok: true, nonBlank: false } }).reasons.includes('png-not-nonblank'))
  assert.ok(vb.evaluateCapture({ ...good, status: 503 }).reasons.includes('5xx'))
  assert.ok(vb.evaluateCapture({ ...good, finalPath: '/admin' }).reasons.includes('wrong-route'))
  assert.ok(vb.evaluateCapture({ ...good, appliedTheme: 'dark' }).reasons.includes('applied-theme-mismatch'))
  assert.ok(vb.evaluateCapture({ ...good, horizontalOverflow: true }).reasons.includes('horizontal-overflow'))
  const adminBase = {
    ...good,
    finalPath: '/admin/login',
    requestedPath: '/admin/login',
    expectedPaths: ['/admin/login', '/admin', '/admin/unauthorized'],
    adminScreen: 'unknown',
  }
  assert.equal(vb.evaluateCapture({ ...adminBase, status: 403 }).ok, true)
  assert.ok(vb.evaluateCapture({ ...adminBase, status: 200 }).reasons.includes('admin-screen-unknown'))
  assert.equal(vb.evaluateCapture({ ...adminBase, status: 200, adminScreen: 'access-denied' }).ok, true)
  const redirected = vb.evaluateCapture({
    ...good,
    finalPath: '/courses/masa-banishima/screening',
    requestedPath: '/courses/masa-banishima/consent',
    expectedPaths: ['/courses/masa-banishima/consent', '/courses/masa-banishima/screening'],
    alternateGap: 'conditional-screening-redirect',
  })
  assert.equal(redirected.ok, true)
  assert.match(redirected.gap, /conditional-screening-redirect: actual-screen=screening/)
})

test('titles are email-sanitized and screenshot kind follows BASELINE_VIEWPORT_ONLY', () => {
  assert.equal(
    vb.sanitizeTitle('Demo demo-viewer@example.invalid and other@example.invalid', 'demo-viewer@example.invalid'),
    'Demo demo-viewer@example.invalid and [email]',
  )
  assert.equal(vb.screenshotKindForEnv({}), 'fullPage')
  assert.equal(vb.screenshotKindForEnv({ BASELINE_VIEWPORT_ONLY: '1' }), 'viewport')
  assert.equal(vb.screenshotKindForEnv({ BASELINE_VIEWPORT_ONLY: '0' }), 'fullPage')
  assert.equal(vb.isForbiddenLessonPath('/learn/17530'), true)
  assert.equal(vb.isForbiddenLessonPath('/learn/17532/99'), true)
  assert.equal(vb.isForbiddenLessonPath('/learn/17531'), false)
})

// ---------------------------------------------------------------------------
// Offline runtime probes. Everything below uses in-memory mocks or a vm-run
// in-page probe: no browser, no network and no filesystem writes (the only
// read is the module source for the static "no raw error" guard assertion).
// ---------------------------------------------------------------------------

const STAGING = 'https://course-hub-private-preview.onrender.com'
const TEST_EMAIL = 'demo-viewer@example.invalid'

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function pngBytes() {
  return vb.encodePngForTest({
    width: 2, height: 2, colorType: 6,
    colorAt: (x) => (x === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255]),
  })
}

function makeSnapshot(overrides = {}) {
  return {
    finalUrl: STAGING + '/login',
    title: 'Login',
    applied: 'light',
    colorScheme: '',
    stored: 'light',
    cookie: 'light',
    scrollHeight: 100,
    scrollWidth: 390,
    clientWidth: 390,
    bodyBackground: 'rgb(255, 255, 255)',
    bodyTextColor: 'rgb(0, 0, 0)',
    backgroundChain: ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'],
    designColors: [],
    pii: { unexpectedEmails: 0, renderedEmailCount: 0, publicNameRendered: false },
    identity: { nameDisplayed: false, matches: false },
    adminScreen: 'login',
    ...overrides,
  }
}

function mockPage({ snapshot, picked = null, gotoUrls = [], currentUrl = STAGING + '/login', lessonRewrite = null, screenshotCalls = [] } = {}) {
  let url = currentUrl
  let rewrote = false
  return {
    screenshotCalls,
    waitForFunction: async () => ({ dispose: async () => {} }),
    locator: () => {
      const locator = { evaluateAll: async () => [], filter: () => locator, locator: () => locator }
      return locator
    },
    evaluate: async (fn) => {
      if (fn === vb.snapshotInPage) return clone(snapshot)
      if (fn === q2b.Q2B_discoverVideoCourse) return picked
      return null
    },
    goto: async (target) => {
      gotoUrls.push(target)
      url = target
      return { status: () => 200 }
    },
    url: () => url,
    waitForLoadState: async () => {},
    waitForTimeout: async () => {
      if (lessonRewrite && !rewrote) {
        rewrote = true
        url = `${STAGING}/learn/${lessonRewrite.id}?lesson=${lessonRewrite.lesson}`
      }
    },
    screenshot: async (opts) => { screenshotCalls.push(opts) },
    on: () => {},
    close: async () => {},
    fill: async () => {},
    click: async () => {},
    waitForURL: async () => {},
  }
}

function mockCtx({ page, getHandler = null } = {}) {
  const requestCalls = []
  return {
    requestCalls,
    request: {
      get: async (url, options) => {
        requestCalls.push({ url, options })
        if (getHandler) return getHandler(url, options)
        return { status: () => 200, ok: () => true, headers: () => ({}) }
      },
    },
    newPage: async () => page,
    route: async () => {},
    addInitScript: async () => {},
    addCookies: async () => {},
    close: async () => {},
  }
}

function entryFor(pageKey, width = 390, theme = 'light') {
  return vb.buildMatrix().find((entry) => entry.pageKey === pageKey && entry.width === width && entry.theme === theme)
}

function captureFrom({ page, entry, bytes = pngBytes(), response = { status: () => 200 }, extraEntry = {}, baseOrigin = null, loginDiagnostics = null }) {
  return vb.buildCapture({
    page, response, entry: { ...entry, ...extraEntry },
    expectedEmail: TEST_EMAIL, outDir: testOutDir, screenshotKind: 'fullPage',
    consoleErrorCount: () => 0, q2b, screenshotBytes: bytes, baseOrigin, loginDiagnostics,
  })
}

function evaluateRecord(capture, direction = 'light-gt-dark') {
  const spec = vb.PAGE_SPECS.find((item) => item.pageKey === capture.pageKey) || {}
  return vb.evaluateCapture({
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
    luminanceDirectionValue: direction,
    adminScreen: spec.isAdmin ? (capture.adminScreen || 'unknown') : undefined,
    optionalUnavailable: spec.optionalUnavailable,
    alternateGap: spec.alternateGap,
  })
}

test('buildCapture returns metadata for a successful capture and stores one consistent PNG ok field', async () => {
  const entry = entryFor('signed-out-login')
  const page = mockPage({ snapshot: makeSnapshot() })
  const capture = await captureFrom({ page, entry })
  assert.equal(capture.screenshot, 'baseline/signed-out-login-390-light.png')
  assert.equal(capture.screenshotKind, 'fullPage')
  assert.equal(capture.png.ok, true)
  assert.equal(capture.png.nonBlank, true)
  assert.equal(Object.prototype.hasOwnProperty.call(capture.png, 'decodeOk'), false)
  assert.equal(capture.width, 390)
  assert.equal(capture.height, 844)
  assert.equal(capture.requestedTheme, 'light')
  assert.equal(evaluateRecord(capture).ok, true)
})

test('finalizeCaptures pairs light/dark by requestedTheme and width and keeps original failure reasons', () => {
  const common = {
    pageKey: 'signed-out-login',
    routeTemplate: '/login', requestedPath: '/login', finalPath: '/login', status: 200,
    appliedTheme: 'light', storedTheme: 'light', cookieTheme: 'light',
    horizontalOverflow: false, png: { ok: true, nonBlank: true },
    luminanceDirection: null, preReasons: [], reasons: [], gap: null, ok: false,
  }
  const light = { ...common, width: 390, height: 844, requestedTheme: 'light', luminance: 0.9 }
  const dark = { ...common, width: 390, height: 844, requestedTheme: 'dark', appliedTheme: 'dark', storedTheme: 'dark', cookieTheme: 'dark', luminance: 0.1 }
  const failed = vb.failureCapture(entryFor('signed-out-login', 1280, 'light'), 'capture-error:reference')
  vb.finalizeCaptures([light, dark, failed])
  assert.equal(light.luminanceDirection, 'light-gt-dark')
  assert.equal(dark.luminanceDirection, 'light-gt-dark')
  assert.equal(light.ok, true)
  assert.equal(dark.ok, true)
  assert.ok(failed.reasons.includes('capture-error:reference'))
  assert.ok(failed.reasons.includes('missing-pair'))
  assert.equal(failed.gap, 'capture-error:reference')
  assert.equal(failed.ok, false)
})

test('discoverVideoAndLesson discovers on /learn, navigates only the safe course and redacts resolved ids', async () => {
  const gotoUrls = []
  const page = mockPage({
    snapshot: makeSnapshot({ finalUrl: STAGING + '/learn/4242?lesson=77' }),
    picked: { id: '4242', source: 'video-course-card' },
    gotoUrls,
    currentUrl: STAGING + '/learn',
    lessonRewrite: { id: '4242', lesson: '77' },
  })
  const ctx = mockCtx({ page })
  const result = await vb.discoverVideoAndLesson(
    ctx, entryFor('signed-in-video-course'), STAGING, STAGING, TEST_EMAIL,
    testOutDir, 'fullPage', () => {}, 'vb:test', pngBytes(),
  )
  assert.deepEqual(gotoUrls, [STAGING + '/learn', STAGING + '/learn/4242'])
  assert.ok(!gotoUrls.some((url) => url.includes('{id}')))
  assert.equal(result.videoId, '4242')
  assert.equal(result.lesson, '77')
  const serialized = JSON.stringify(result.capture)
  assert.ok(!serialized.includes('4242'))
  assert.ok(!serialized.includes('lesson=77'))
  assert.equal(result.capture.routeTemplate, '/learn/{id}')
  assert.equal(result.capture.requestedPath, '/learn/{id}')
  assert.equal(result.capture.finalPath, '/learn/{id}?lesson={id}')
})

test('capturePage redacts resolved lesson ids in every serialized route field', async () => {
  const gotoUrls = []
  const navigateUrl = `${STAGING}/learn/4242?lesson=77`
  const page = mockPage({ snapshot: makeSnapshot({ finalUrl: navigateUrl }), gotoUrls, currentUrl: navigateUrl })
  const ctx = mockCtx({ page })
  const capture = await vb.capturePage({
    ctx,
    entry: { ...entryFor('signed-in-video-lesson'), routeTemplate: '/learn/{id}?lesson={id}', navigateUrl },
    baseUrl: STAGING, baseOrigin: STAGING, expectedEmail: TEST_EMAIL, outDir: testOutDir,
    screenshotKind: 'fullPage', note: () => {}, scope: 'vb:test', screenshotBytes: pngBytes(),
  })
  assert.deepEqual(gotoUrls, [navigateUrl])
  const serialized = JSON.stringify(capture)
  assert.ok(!serialized.includes('4242'))
  assert.ok(!serialized.includes('lesson=77'))
  assert.equal(capture.routeTemplate, '/learn/{id}?lesson={id}')
  assert.equal(capture.requestedPath, '/learn/{id}?lesson={id}')
})

test('initThemedContext uses a url-only cookie and closes the context when setup fails', async () => {
  const events = []
  const ctx = {
    route: async () => events.push('route'),
    addInitScript: async () => events.push('init'),
    addCookies: async (cookies) => events.push(cookies),
    close: async () => events.push('close'),
  }
  const vp = { width: 390, height: 844, isMobile: true, hasTouch: true }
  const result = await vb.initThemedContext(
    { newContext: async (opts) => { events.push(opts); return ctx } },
    vp, 'light', STAGING, STAGING, 'vb:test', async () => {}, () => {}, q2b,
  )
  assert.equal(result, ctx)
  const cookies = events.find((event) => Array.isArray(event))
  assert.equal(cookies.length, 1)
  assert.equal(cookies[0].url, STAGING + '/')
  assert.equal(Object.prototype.hasOwnProperty.call(cookies[0], 'path'), false)
  assert.ok(!events.includes('close'))

  let closed = false
  const badCtx = {
    route: async () => { throw new Error('boom') },
    addInitScript: async () => {},
    addCookies: async () => {},
    close: async () => { closed = true },
  }
  await assert.rejects(() => vb.initThemedContext(
    { newContext: async () => badCtx }, vp, 'dark', STAGING, STAGING, 'vb:test',
    async () => {}, () => {}, q2b,
  ))
  assert.equal(closed, true)
})

test('initThemedContext sets extraHTTPHeaders Origin and requestWithSafeRedirects sends it per GET (fake API authorizes only matching Origin)', async () => {
  const baseOrigin = STAGING
  const events = []
  const ctx = {
    route: async () => events.push('route'),
    addInitScript: async () => events.push('init'),
    addCookies: async (cookies) => events.push(cookies),
    close: async () => events.push('close'),
  }
  const vp = { width: 390, height: 844, isMobile: true, hasTouch: true }
  await vb.initThemedContext(
    { newContext: async (opts) => { events.push(opts); return ctx } },
    vp, 'light', STAGING, baseOrigin, 'vb:test', async () => {}, () => {}, q2b,
  )
  const opts = events.find((event) => event && !Array.isArray(event) && event.viewport)
  assert.deepEqual(opts.extraHTTPHeaders, { Origin: baseOrigin })

  // Fake API: 200 only when Origin matches; otherwise 307 /login (or user null).
  const fakeGet = async (_url, options) => {
    const origin = options && options.headers ? options.headers.Origin : undefined
    if (origin === baseOrigin) {
      return {
        status: () => 200,
        headers: () => ({}),
        json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
      }
    }
    return { status: () => 307, headers: () => ({ location: '/login' }), json: async () => ({ user: null }) }
  }

  // Document preflight / safe GET helper must pass authorized.
  const seen = []
  const requestContext = { get: async (url, options) => { seen.push({ url, options }); return fakeGet(url, options) } }
  const preflight = await vb.requestWithSafeRedirects(requestContext, baseOrigin + '/learn', baseOrigin, { timeout: 1000, maxRedirects: 0 })
  assert.equal(preflight.ok, true)
  assert.equal(preflight.status, 200)
  assert.equal(seen.length, 1)
  assert.equal(seen[0].options.headers.Origin, baseOrigin)
  assert.equal(seen[0].options.maxRedirects, 0)

  // /api/users/me helper must also send matching Origin and pass authorized.
  const meSeen = []
  const meCtx = { get: async (url, options) => { meSeen.push({ url, options }); return fakeGet(url, options) } }
  const identity = await vb.readUsersMeIdentity(meCtx, baseOrigin, TEST_EMAIL, 2)
  assert.equal(identity.ok, true)
  assert.equal(identity.source, 'users-me')
  assert.equal(meSeen.length, 1)
  assert.equal(meSeen[0].options.headers.Origin, baseOrigin)

  // Existing refusal-before-GET guard remains: off-origin is refused before any GET.
  const offSeen = []
  const off = await vb.requestWithSafeRedirects({ get: async (url, options) => { offSeen.push({ url, options }); return fakeGet(url, options) } },
    'https://evil.example/learn', baseOrigin, { timeout: 1000, maxRedirects: 0 })
  assert.equal(off.ok, false)
  assert.equal(off.reason, 'off-origin')
  assert.equal(offSeen.length, 0)
})

test('staging SHA is env-only, must be full 40 hex, and is required only off loopback', async () => {
  const fullSha = 'D7EBE15A2B5D00DDAA25149117E9D9CC6232F402'
  const lower = fullSha.toLowerCase()
  assert.equal(vb.isFullCommitSha(fullSha), true)
  for (const bad of ['', 'd7ebe15', 'abc1234', fullSha + '0', 'z'.repeat(40), fullSha + '\nextra']) {
    assert.equal(vb.isFullCommitSha(bad), false, String(bad))
  }
  assert.equal(vb.commitShaRequiredForOrigin(STAGING), true)
  assert.equal(vb.commitShaRequiredForOrigin('http://localhost:8866'), false)
  assert.equal(vb.commitShaRequiredForOrigin('https://gameofcreation.tech'), false)

  // No request context is ever used: the module neither queries Render nor health.
  const noNetwork = { request: { get: async () => { throw new Error('must not fetch') } } }
  assert.deepEqual(vb.readStagingCommitSha(noNetwork, STAGING, STAGING, {}), {
    sha: null, source: 'missing-required', required: true, ok: false,
  })
  assert.deepEqual(vb.readStagingCommitSha(noNetwork, 'http://localhost:8866', 'http://localhost:8866', {}), {
    sha: null, source: 'local-unknown', required: false, ok: true,
  })
  assert.deepEqual(vb.readStagingCommitSha(noNetwork, STAGING, STAGING, { STAGING_COMMIT_SHA: 'd7ebe15' }), {
    sha: null, source: 'invalid', required: true, ok: false,
  })
  assert.deepEqual(vb.readStagingCommitSha(noNetwork, STAGING, STAGING, { STAGING_COMMIT_SHA: fullSha }), {
    sha: lower, source: 'env', required: true, ok: true,
  })
})

test('known SHA is attached to every capture and own guard counts stay separate from runner blocked[]', () => {
  const sha = 'd7ebe15a2b5d00ddaa25149117e9d9cc6232f402'
  const captures = vb.withCommitInfo([
    { pageKey: 'a', width: 390, requestedTheme: 'light', reasons: [] },
    { pageKey: 'b', width: 390, requestedTheme: 'light', reasons: [] },
  ], { sha, source: 'env' })
  for (const capture of captures) {
    assert.equal(capture.stagingCommitSha, sha)
    assert.equal(capture.commitShaSource, 'env')
  }
  const counted = vb.attachGuardCounts(captures, { 'signed-out:390-light': 2 }, {
    'a|390|light': 'signed-out:390-light', 'b|390|light': 'none',
  })
  assert.equal(counted[0].guardBlocked, 2)
  assert.equal(counted[1].guardBlocked, 0)
  const manifest = vb.buildManifest({ stagingCommitSha: sha, commitShaSource: 'env', captures: counted, guard: { ownBlocked: 2 } })
  assert.equal(manifest.captures[0].guardBlocked, 2)
  assert.equal(manifest.guard.ownBlocked, 2)
  assert.equal(manifest.guard.sharedCounter, 'blocked')
})

test('redirect policy validates origin, forbidden ids and chain length before each read-only GET', async () => {
  assert.equal(vb.classifyRequest({ url: STAGING + '/learn/17530', method: 'GET', baseOrigin: STAGING }), 'forbidden-course')
  assert.equal(vb.classifyRequest({ url: 'https://gameofcreation.tech/x', method: 'GET', baseOrigin: STAGING }), 'off-origin')
  assert.equal(vb.classifyRequest({ url: STAGING + '/api/x', method: 'POST', baseOrigin: STAGING }), 'write-method')
  assert.equal(vb.classifyRequest({ url: STAGING + '/auth/test-login', method: 'POST', baseOrigin: STAGING }), null)
  assert.equal(vb.validateRedirectTarget({ location: '//evil.example/x', fromUrl: STAGING + '/a', baseOrigin: STAGING }).ok, false)

  const seen = []
  const ctx = mockCtx({
    getHandler: async (url, options) => {
      seen.push({ url, maxRedirects: options.maxRedirects })
      if (url.endsWith('/a')) return { status: () => 302, headers: () => ({ location: '/b' }) }
      return { status: () => 200, ok: () => true, headers: () => ({}) }
    },
  })
  const resolved = await vb.requestWithSafeRedirects(ctx.request, STAGING + '/a', STAGING)
  assert.equal(resolved.ok, true)
  assert.equal(resolved.url, STAGING + '/b')
  assert.deepEqual(seen.map((item) => item.maxRedirects), [0, 0])

  const loop = mockCtx({ getHandler: async () => ({ status: () => 302, headers: () => ({ location: '/a' }) }) })
  const refused = await vb.requestWithSafeRedirects(loop.request, STAGING + '/a', STAGING, { maxRedirects: 1 })
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'redirect-chain-too-long')
})

function guardHarness(state = vb.createGuardState()) {
  let handler = null
  const notes = []
  const addedCookies = []
  const okResponse = () => ({ status: () => 200, headers: () => ({}), body: async () => Buffer.alloc(0) })
  const redirect = (location, status = 302) => ({
    status: () => status,
    headers: () => ({ location }),
    body: async () => Buffer.from('body-must-never-be-forwarded'),
  })
  const install = (get = okResponse) => vb.installBaselineGuard({
    route: async (pattern, fn) => { handler = fn },
    request: { get },
    addCookies: async (cookies) => { addedCookies.push(...cookies) },
  }, 'vb:test', STAGING, (line) => notes.push(line), state)
  const makeRoute = (url, method, response) => {
    const actions = []
    return {
      actions,
      request: () => ({ url: () => url, method: () => method }),
      fetch: async (opts) => { actions.push({ kind: 'fetch', opts }); return response },
      fulfill: async (value) => { actions.push({ kind: 'fulfill', value }) },
      abort: async () => { actions.push({ kind: 'abort' }) },
    }
  }
  return { get handler() { return handler }, notes, okResponse, redirect, install, makeRoute, state, addedCookies }
}

test('baseline guard blocks off-origin, forbidden and ambiguous requests before fetch', async () => {
  const h = guardHarness()
  h.install()
  for (const url of ['https://gameofcreation.tech/x', `${STAGING}/learn/17530`, `${STAGING}/learn/%31%37%35%33%30`, `${STAGING}/learn/%2F17530`]) {
    const route = h.makeRoute(url, 'GET', h.okResponse())
    await h.handler(route)
    assert.deepEqual(route.actions.map((a) => a.kind), ['abort'], url)
  }
  const allowed = h.makeRoute(`${STAGING}/auth/test-login`, 'POST', h.okResponse())
  await h.handler(allowed)
  assert.deepEqual(allowed.actions.map((a) => a.kind), ['fetch', 'fulfill'])
  assert.equal(allowed.actions[0].opts.maxRedirects, 0)
})

test('baseline guard refuses every browser GET 3xx, never forwarding or rewriting a Location', async () => {
  const redirects = [
    { status: 302, location: '/y', label: 'same-origin get', expectedDestination: '/y', allowed: true },
    { status: 307, location: '/api/progress-action', label: 'changing get destination', expectedDestination: '/api/progress-action', allowed: true },
    { status: 308, location: 'https://gameofcreation.tech/learn', label: 'off-origin get', expectedDestination: '/learn', allowed: false },
    { status: 303, location: '/learn/%31%37%35%33%30', label: 'encoded forbidden get', expectedDestination: '/learn/{id}', allowed: false },
  ]
  for (const item of redirects) {
    const h = guardHarness()
    let gets = 0
    h.install(async () => { gets++; return h.okResponse() })
    const route = h.makeRoute(`${STAGING}/x`, 'GET', h.redirect(item.location, item.status))
    await h.handler(route)
    assert.deepEqual(route.actions.map((a) => a.kind), ['fetch', 'abort'], item.label)
    assert.equal(route.actions[0].opts.maxRedirects, 0)
    assert.equal(gets, 0, `manual follow for ${item.label}`)
    assert.ok(!JSON.stringify(route.actions).includes('body-must-never-be-forwarded'))
    assert.ok(h.notes.some((line) => line.includes('redirect-not-forwarded')), item.label)
    const refusedLine = h.notes.find((line) => line.includes('guard refused-3xx'))
    assert.ok(refusedLine, `missing refused-3xx note for ${item.label}`)
    assert.ok(refusedLine.includes(`destination=${item.expectedDestination}`), `${item.label}: ${refusedLine}`)
    assert.ok(refusedLine.includes(`allowedDestination=${item.allowed}`), `${item.label}: ${refusedLine}`)
    assert.ok(!refusedLine.includes('gameofcreation.tech'), `${item.label} leaked raw origin`)
    assert.ok(!refusedLine.includes('%31%37%35%33%30'), `${item.label} leaked raw encoded id`)
    assert.ok(!refusedLine.includes('https://'), `${item.label} leaked raw URL`)
    assert.equal(h.state.redirectAborted.destination, item.expectedDestination, `${item.label} state destination`)
    assert.equal(h.state.redirectAborted.allowedDestination, item.allowed, `${item.label} state allowed`)
  }
})

test('baseline guard refuses login POST 307/308 and never replays the POST or follows its Location', async () => {
  for (const [path, status, location] of [
    ['/auth/test-login', 307, '/api/progress-action'],
    ['/api/users/login', 308, '/learn'],
    ['/auth/test-login', 302, 'https://gameofcreation.tech/learn'],
  ]) {
    const h = guardHarness()
    let gets = 0
    h.install(async () => { gets++; return h.okResponse() })
    const route = h.makeRoute(STAGING + path, 'POST', h.redirect(location, status))
    await h.handler(route)
    assert.deepEqual(route.actions.map((a) => a.kind), ['fetch', 'abort'], `${path} ${status}`)
    assert.equal(gets, 0, 'login redirect was followed with a GET')
    assert.ok(!JSON.stringify(route.actions).includes('body-must-never-be-forwarded'))
  }
})

test('document GET redirects are still resolved manually before page.goto with maxRedirects:0', async () => {
  const options = []
  const ctx = mockCtx({
    getHandler: async (url, opts) => {
      options.push({ url, maxRedirects: opts.maxRedirects })
      if (url.endsWith('/a')) return { status: () => 302, headers: () => ({ location: '/b' }) }
      if (url.endsWith('/b')) return { status: () => 307, headers: () => ({ location: '/c' }) }
      return { status: () => 200, ok: () => true, headers: () => ({}) }
    },
  })
  const gotoUrls = []
  const page = mockPage({ gotoUrls, snapshot: makeSnapshot() })
  const response = await vb.navigateSafely(page, ctx.request, STAGING + '/a', STAGING, 'vb:test', () => {})
  assert.equal(response.status(), 200)
  assert.deepEqual(gotoUrls, [STAGING + '/c'])
  assert.deepEqual(options.map((o) => o.maxRedirects), [0, 0, 0])
})

function fakeElement(tag, text, extra = {}) {
  return {
    tagName: tag.toUpperCase(),
    textContent: text,
    innerText: text,
    children: extra.children || [],
    parentElement: extra.parentElement || null,
    hidden: false,
    value: extra.value || '',
    hasAttribute: (name) => !!(extra.attrs && extra.attrs.has(name)),
    getAttribute: (name) => {
      const values = extra.attrValues || {}
      return Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : null
    },
    getBoundingClientRect: () => ({ width: extra.width == null ? 10 : extra.width, height: 10 }),
    querySelectorAll: () => [],
    querySelector: () => null,
    matches: () => false,
  }
}

/** Run the real in-page probe in a vm against a minimal fake DOM. */
function vmSnapshot({ guideName = '', accountName = null, adminDenied = false, loginForm = false, scrollWidth = 390, clientWidth = 390, bodyText = '', attrs = ['data-light'], attrValues = {}, colorScheme = 'light', prefersDark = false, extraElements = [] } = {}) {
  const root = fakeElement('html', '', { attrs: new Set(attrs), attrValues })
  root.style = { colorScheme }
  root.scrollHeight = 100
  root.scrollWidth = scrollWidth
  root.clientWidth = clientWidth
  const body = fakeElement('body', bodyText)
  body.parentElement = root
  let nameLabel = null
  if (accountName !== null) {
    const label = fakeElement('span', 'שם')
    const value = fakeElement('span', accountName)
    const parent = fakeElement('div', '', { children: [label, value] })
    label.parentElement = parent
    value.parentElement = parent
    nameLabel = label
  }
  const denied = adminDenied ? fakeElement('p', 'אין לך הרשאת ניהול') : null
  const guide = guideName ? fakeElement('strong', guideName) : null
  const login = loginForm ? fakeElement('input', '') : null
  const document = {
    documentElement: root,
    body,
    title: 'Probe',
    cookie: 'tdspace-theme=light',
    querySelectorAll: (selector) => {
      if (selector === '.guide-note strong') return guide ? [guide] : []
      if (selector === 'h2, p, span') return nameLabel ? [nameLabel] : []
      if (selector === 'h1, p') return denied ? [denied] : []
      if (selector === 'body *') return extraElements
      return []
    },
    querySelector: () => login,
  }
  const sandbox = {
    document,
    window: {
      matchMedia: (query) => ({ matches: /dark/.test(String(query)) && prefersDark === true }),
      getComputedStyle: (el) => (el && el.__style) || { display: 'block', visibility: 'visible', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', borderTopColor: 'rgb(0, 0, 0)' },
      localStorage: { getItem: () => 'light' },
      location: { href: STAGING + '/courses/masa-banishima' },
    },
  }
  const fn = vm.runInNewContext(`(${vb.snapshotInPage.toString()})`, sandbox)
  return fn({
    expectedEmail: TEST_EMAIL,
    allowedEmails: [TEST_EMAIL, vb.SUPPORT_EMAIL],
    cookieName: vb.COOKIE_NAME,
    storageKey: vb.STORAGE_KEY,
    demoNames: Array.from(vb.DEMO_DISPLAY_NAMES),
    nameMarkers: [...vb.PUBLIC_NAME_MARKERS],
  })
}

test('unresolved public-name masking refuses screenshots with a generic reason and no name text', async () => {
  const named = vmSnapshot({ guideName: 'REAL_PERSON_XYZ' })
  assert.equal(named.pii.publicNameRendered, true)
  assert.ok(!JSON.stringify(named).includes('REAL_PERSON_XYZ'))
  assert.equal(vmSnapshot({}).pii.publicNameRendered, false)

  const screenshotCalls = []
  const page = mockPage({ snapshot: named, screenshotCalls })
  page.screenshot = async () => { throw new Error('screenshot must be refused') }
  const capture = await vb.buildCapture({
    page, response: { status: () => 200 }, entry: entryFor('signed-out-landing'),
    expectedEmail: TEST_EMAIL, outDir: testOutDir, screenshotKind: 'fullPage',
    consoleErrorCount: () => 0, q2b,
  })
  assert.equal(capture.screenshot, null)
  assert.equal(capture.png, null)
  assert.ok(capture.preReasons.includes('personal-name-rendered'))
  vb.finalizeCaptures([capture])
  assert.ok(capture.reasons.includes('personal-name-rendered'))
  assert.equal(capture.gap, 'personal-name-rendered')
  assert.equal(capture.ok, false)
  assert.equal(screenshotCalls.length, 0)
})

test('email classification stays exact and every rendered email requires masking', async () => {
  assert.equal(vb.SUPPORT_EMAIL, 'the.digital.reality.space@gmail.com')
  const support = vmSnapshot({ bodyText: `עזרה ויצירת קשר: ${vb.SUPPORT_EMAIL}` })
  assert.equal(support.pii.renderedEmailCount, 1)
  assert.equal(support.pii.unexpectedEmails, 0)
  const upper = vmSnapshot({ bodyText: vb.SUPPORT_EMAIL.toUpperCase() })
  assert.equal(upper.pii.unexpectedEmails, 0)
  const mixed = vmSnapshot({ bodyText: `${TEST_EMAIL} ${vb.SUPPORT_EMAIL} synthetic-person@example.invalid` })
  assert.equal(mixed.pii.unexpectedEmails, 1)
  const lookalike = vmSnapshot({ bodyText: `assistant.${vb.SUPPORT_EMAIL}` })
  assert.equal(lookalike.pii.unexpectedEmails, 1)

  const accepted = await vb.buildCapture({
    page: mockPage({ snapshot: support }), response: { status: () => 200 },
    entry: entryFor('signed-out-login'), expectedEmail: TEST_EMAIL, outDir: testOutDir,
    screenshotKind: 'fullPage', consoleErrorCount: () => 0, q2b, screenshotBytes: pngBytes(),
  })
  assert.ok(!accepted.preReasons.includes('unexpected-email-rendered'))
  assert.equal(accepted.screenshot, null)
  assert.ok(accepted.preReasons.includes('name-mask-unresolved'), 'injected bytes cannot bypass rendered email masking')

  const refused = await vb.buildCapture({
    page: mockPage({ snapshot: mixed }), response: { status: () => 200 },
    entry: entryFor('signed-out-login'), expectedEmail: TEST_EMAIL, outDir: testOutDir,
    screenshotKind: 'fullPage', consoleErrorCount: () => 0, q2b, screenshotBytes: pngBytes(),
  })
  assert.ok(refused.preReasons.includes('name-mask-unresolved'))
  assert.equal(refused.screenshot, null)
})

test('synthetic identity classification stays exact and overflow has zero tolerance', async () => {
  const demo = vmSnapshot({ accountName: 'Demo learner' })
  assert.equal(demo.identity.nameDisplayed, true)
  assert.equal(demo.identity.matches, true)
  assert.equal(vmSnapshot({ accountName: 'Someone Else' }).identity.matches, false)
  assert.equal(vmSnapshot({ accountName: 'demo-viewer' }).identity.matches, false)

  const accepted = await captureFrom({
    page: mockPage({ snapshot: makeSnapshot({ finalUrl: STAGING + '/account', identity: { nameDisplayed: false, matches: true } }) }),
    entry: entryFor('signed-in-account'),
  })
  assert.ok(!accepted.preReasons.includes('demo-viewer-name-mismatch'))
  const rejected = await captureFrom({
    page: mockPage({ snapshot: makeSnapshot({ finalUrl: STAGING + '/account', identity: { nameDisplayed: true, matches: false } }) }),
    entry: entryFor('signed-in-account'),
  })
  assert.ok(rejected.preReasons.includes('demo-viewer-name-mismatch'))

  assert.equal((await captureFrom({ page: mockPage({ snapshot: vmSnapshot({ scrollWidth: 390, clientWidth: 390 }) }), entry: entryFor('signed-out-login') })).horizontalOverflow, false)
  assert.equal((await captureFrom({ page: mockPage({ snapshot: vmSnapshot({ scrollWidth: 391, clientWidth: 390 }) }), entry: entryFor('signed-out-login') })).horizontalOverflow, true)
})

test('unlocatable unverified account display name stays a failing privacy-safe gap', async () => {
  const unknownName = 'Synthetic Unknown Name' // placeholder only; never a real value
  // VM snapshot detects mismatch for a non-allowlisted displayed name, but the
  // name value itself must never be copied into capture/gap output.
  const snap = vmSnapshot({ accountName: unknownName })
  assert.equal(snap.identity.nameDisplayed, true)
  assert.equal(snap.identity.matches, false)

  const captures = []
  for (const width of [390, 1280]) {
    for (const theme of ['light', 'dark']) {
      const entry = entryFor('signed-in-account', width, theme)
      const capture = await captureFrom({
        page: mockPage({
          snapshot: makeSnapshot({
            finalUrl: STAGING + '/account',
            identity: { nameDisplayed: true, matches: false },
            applied: theme,
            stored: theme,
            cookie: theme,
          }),
        }),
        entry,
      })
      // Preflight refused the screenshot because the displayed name is not the
      // verified synthetic Demo learner allowlist.
      assert.equal(capture.screenshot, null)
      assert.equal(capture.png, null)
      assert.ok(capture.preReasons.includes('demo-viewer-name-mismatch'))
      captures.push(capture)
    }
  }

  vb.finalizeCaptures(captures)

  const gaps = []
  for (const capture of captures) {
    if (capture.gap) gaps.push({
      pageKey: capture.pageKey, width: capture.width, theme: capture.requestedTheme,
      fails: !capture.ok,
      na: capture.gap.startsWith('unavailable-page') || capture.gap === 'unverified-account-display-name',
      reason: capture.gap,
    })
  }

  assert.equal(captures.length, 4)
  assert.equal(gaps.length, 4)
  for (const capture of captures) {
    assert.equal(capture.ok, false)
    assert.equal(capture.screenshot, null)
    assert.equal(capture.png, null)
    assert.equal(capture.gap, 'unverified-account-display-name')
    assert.ok(capture.reasons.includes('demo-viewer-name-mismatch'))
  }
  for (const gap of gaps) {
    assert.equal(gap.pageKey, 'signed-in-account')
    assert.equal(gap.na, true)
    assert.equal(gap.fails, true)
    assert.equal(gap.reason, 'unverified-account-display-name')
  }

  // No actual displayed-name value is serialized into capture/gap output.
  const serialized = JSON.stringify({ captures, gaps })
  assert.ok(!serialized.includes(unknownName))
})

test('capture errors keep typed causes without raw messages and unavailable pages keep failing gaps', async () => {
  assert.equal(vb.safeCaptureErrorReason(Object.assign(new Error('x'), { name: 'ReferenceError' })), 'capture-error:reference')
  assert.equal(vb.safeCaptureErrorReason(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'capture-error:timeout')
  assert.equal(vb.safeCaptureErrorReason({ code: 'navigation-refused' }), 'capture-error:navigation-refused')
  assert.equal(vb.safeCaptureErrorReason(new Error('boom')), 'capture-error:generic')

  const page = mockPage({ snapshot: makeSnapshot() })
  page.goto = async () => { const err = new Error('raw secret detail'); err.name = 'ReferenceError'; throw err }
  const failed = await vb.capturePage({
    ctx: mockCtx({ page }), entry: entryFor('signed-out-login'),
    baseUrl: STAGING, baseOrigin: STAGING, expectedEmail: TEST_EMAIL, outDir: testOutDir,
    screenshotKind: 'fullPage', note: () => {}, scope: 'vb:test', screenshotBytes: pngBytes(),
  })
  assert.ok(failed.reasons.some((reason) => reason.includes('capture-error:reference')))
  assert.ok(!JSON.stringify(failed).includes('raw secret detail'))

  const unavailable = await captureFrom({
    page: mockPage({ snapshot: makeSnapshot({ finalUrl: STAGING + '/courses/masa-banishima' }) }),
    entry: entryFor('signed-out-landing'),
    response: { status: () => 404 },
  })
  vb.finalizeCaptures([unavailable])
  assert.ok(unavailable.reasons.includes('unexpected-status'))
  assert.equal(unavailable.ok, false)
})

test('login waits for POST, validates cookie+identity, then explicitly navigates to /learn (200) with structured diagnostics', async () => {
  const events = []
  const gotoUrls = []
  const notes = []
  const page = mockPage({ gotoUrls, snapshot: makeSnapshot() })
  page.fill = async (selector) => { events.push(`page-wide:fill:${selector}`) }
  page.click = async (selector) => { events.push(`page-wide:click:${selector}`) }
  // DOM order: the Google form (with its own submit) precedes the password form.
  const forms = [{ name: 'google', hasPassword: false }, { name: 'password', hasPassword: true }]
  page.locator = (selector) => {
    assert.equal(selector, 'form:has(input[type=password], input[name=password])')
    const matched = forms.filter((form) => form.hasPassword)
    return {
      count: async () => matched.length,
      locator: (child) => ({
        fill: async () => events.push(`${matched[0].name}:fill:${child}`),
        click: async () => events.push(`${matched[0].name}:click:${child}`),
      }),
    }
  }
  const postResponse = {
    status: () => 200, url: () => STAGING + '/api/users/login',
    request: () => ({ method: () => 'POST' }),
    json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
  }
  page.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
  page.url = () => STAGING + '/learn'
  const state = vb.createGuardState()
  state.loginPosts = 1
  state.loginStatus = 200
  state.sessionCookiePresent = true
  const ctx = { cookies: async () => [{ name: 'payload-token', value: 'synthetic-token' }] }
  const requestContext = { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) }
  const diagnostics = await vb.loginViaRealForm(
    page, ctx, requestContext, STAGING, STAGING,
    TEST_EMAIL, 'synthetic-password', 'vb:test', (line) => notes.push(line), state, 2,
  )
  assert.deepEqual(gotoUrls, [STAGING + '/login?next=/learn', STAGING + '/learn'])
  assert.deepEqual(events, [
    'password:fill:input[name=email], input[type=email]',
    'password:fill:input[type=password], input[name=password]',
    'password:click:button[type=submit]',
  ])
  assert.ok(!events.some((event) => event.startsWith('google:') || event.startsWith('page-wide:')))
  assert.equal(diagnostics.stage, 'authenticated')
  assert.equal(diagnostics.postCount, 1)
  assert.equal(diagnostics.postStatus, 200)
  assert.equal(diagnostics.sessionCookiePresent, true)
  assert.equal(diagnostics.finalPath, '/learn')
  assert.equal(diagnostics.finalStatus, 200)
  assert.equal(diagnostics.identitySource, 'login-json')
  assert.equal(diagnostics.identityEmailMatch, true)
  assert.equal(diagnostics.identityRoleLearner, true)
  assert.equal(diagnostics.identityIdMatch, true)
  assert.equal(diagnostics.identityOk, true)
  assert.equal(diagnostics.ok, true)
  const noteLine = notes.find((line) => line.includes('login-diagnostics'))
  assert.ok(noteLine)
  assert.match(noteLine, /stage=authenticated/)
  assert.match(noteLine, /finalStatus=200/)
  assert.match(noteLine, /identityEmailMatch=true/)
  assert.match(noteLine, /identityRoleLearner=true/)
  assert.match(noteLine, /identityIdMatch=true/)
  assert.ok(!JSON.stringify(notes).includes('synthetic-password'))
  assert.ok(!JSON.stringify(notes).includes('synthetic-token'))
  assert.ok(!JSON.stringify(notes).includes(TEST_EMAIL))

  // Ambiguity fails safely with a typed reason instead of guessing a form.
  page.locator = () => ({ count: async () => 2 })
  let err = null
  try {
    await vb.loginViaRealForm(page, ctx, requestContext, STAGING, STAGING,
      TEST_EMAIL, 'synthetic-password', 'vb:test', (line) => notes.push(line), state, 2)
  } catch (error) { err = error }
  assert.ok(err)
  assert.equal(err.code, 'login-setup:unresolved-login-form')
  assert.equal(vb.safeCaptureErrorReason(err), 'capture-error:login-setup')
  assert.ok(notes.some((line) => line.includes('stage=login-form')))
})

test('a setup failure still produces exactly one failure record per matrix capture', async () => {
  const raw = 'synthetic-person@example.invalid /learn/123?lesson=456 token=abc.def.ghi'
  assert.equal(vb.safeCaptureErrorReason(new Error(raw)), 'capture-error:generic')
  const typed = Object.assign(new Error(raw), { name: 'ReferenceError' })
  assert.equal(vb.safeCaptureErrorReason(typed), 'capture-error:reference')

  const saved = { mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync }
  const records = []
  const notes = []
  fs.mkdirSync = () => {}
  fs.writeFileSync = () => {}
  try {
    const ok = await vb.runVisualBaselineCase({
      browser: {
        newContext: async () => { throw typed },
        close: async () => {},
      },
      installNetworkGuard: async () => {},
      record: (record) => records.push(record),
      note: (line) => notes.push(line),
      redact: () => { throw new Error('raw-message redactor must not be used for errors') },
      baseUrl: 'http://localhost:8866', outDir: testOutDir, target: 'staging',
      email: TEST_EMAIL, password: 'synthetic-password',
      expectedLearnerId: 2,
      adminCredentialLoader: () => ({ ok: false, reason: 'admin-credentials-missing' }),
    })
    assert.equal(ok, false)
    assert.equal(records.length, vb.buildMatrix().length)
    assert.equal(new Set(records.map((record) => record.name)).size, records.length)
    assert.ok(!records.some((record) => /pass |runner|setup refused/.test(record.name)))
    assert.ok(records.every((record) => record.ok === false))
    assert.ok(records.filter((record) => record.raw.auth !== 'admin').every((record) => record.raw.reasons.some((reason) => reason.startsWith('setup-failed:context-init:'))))
    assert.ok(notes.some((line) => line.includes('setup refused setup-failed:context-init:capture-error:reference')))
    const adminRecords = records.filter((record) => record.raw.auth === 'admin')
    assert.equal(adminRecords.length, 4)
    assert.ok(adminRecords.every((record) => record.raw.reasons.includes('admin-credentials-missing') && record.raw.screenshot === null))
    const serialized = JSON.stringify(records) + notes.join('\n')
    for (const secret of ['synthetic-person@example.invalid', '/learn/123', 'lesson=456', 'token=abc.def.ghi']) {
      assert.equal(serialized.includes(secret), false, `raw detail leaked: ${secret}`)
    }
  } finally {
    fs.mkdirSync = saved.mkdirSync
    fs.writeFileSync = saved.writeFileSync
  }

  const source = fs.readFileSync(require.resolve('../ops/qa/visual-baseline.cjs'), 'utf8')
  // err.message is read only for typed abort classification in memory (never logged/stringified).
  const messageReads = source.split('err.message').length - 1
  assert.equal(messageReads, 1, 'err.message only in typed abort classifier')
  assert.ok(source.includes("String(err.message || '')"), 'abort classifier reads message in memory only')
  assert.equal(source.includes('String(err)'), false)
  assert.equal(source.includes('redact(err'), false)
})

test('a successful mocked staging run emits exactly 48 capture records with the SHA on each', async () => {
  const sha = 'd7ebe15a2b5d00ddaa25149117e9d9cc6232f402'
  const savedSha = process.env.STAGING_COMMIT_SHA
  const savedFs = { mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync, readFileSync: fs.readFileSync }
  process.env.STAGING_COMMIT_SHA = sha
  let manifest = null
  fs.mkdirSync = () => {}
  fs.writeFileSync = (file, body) => {
    if (String(file).endsWith('manifest.json')) manifest = JSON.parse(body)
  }
  fs.readFileSync = (file) => String(file).includes('baseline/') ? pngBytes() : savedFs.readFileSync(file)
  try {
    const records = []
    const contexts = []
    const makeContext = (options) => {
      const state = { theme: options.colorScheme || 'light', currentUrl: 'about:blank', routeHandler: null }
      const postResponse = {
        status: () => 200, url: () => STAGING + '/api/users/login',
        request: () => ({ method: () => 'POST' }),
        json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
      }
      const learnResponse = {
        status: () => 200, url: () => STAGING + '/learn',
        request: () => ({ method: () => 'GET' }),
      }
      const page = {
        goto: async (url) => { state.currentUrl = String(url); return { status: () => 200 } },
        url: () => state.currentUrl,
        waitForLoadState: async () => {},
        waitForFunction: async () => ({ dispose: async () => {} }),
        waitForResponse: async (predicate) => predicate(postResponse) ? postResponse : (predicate(learnResponse) ? learnResponse : null),
        waitForURL: async () => {},
        waitForTimeout: async () => {
          const u = new URL(state.currentUrl)
          if (u.pathname === '/learn/4242' && !u.searchParams.has('lesson')) {
            state.currentUrl = `${STAGING}/learn/4242?lesson=77`
          }
        },
        screenshot: async () => pngBytes(),
        on: () => {},
        close: async () => {},
        evaluate: async (fn) => {
          if (fn.name === 'inspectOverviewInPage') return {ok: true}
          if (String(fn).includes("fetch('/admin/api/users/login'")) { state.admin = true; return 200 }
          if (fn === vb.snapshotInPage) {
            const u = new URL(state.currentUrl)
            return {
              ...makeSnapshot({
                finalUrl: state.currentUrl,
                applied: state.theme,
                stored: state.theme,
                cookie: state.theme,
                backgroundChain: state.theme === 'dark' ? ['rgb(16, 27, 24)'] : ['rgb(255, 255, 255)'],
                adminScreen: u.pathname === '/admin' && state.admin ? 'dashboard' : u.pathname.startsWith('/admin') ? 'login' : 'unknown',
              }),
            }
          }
          if (fn === q2b.Q2B_discoverVideoCourse) return { id: '4242', source: 'test-video-card' }
          return null
        },
        locator: (selector) => {
          if (selector !== 'form:has(input[type=password], input[name=password])') return mockPage().locator(selector)
          return {
            count: async () => 1,
            locator: () => ({
              fill: async () => {},
              click: async () => {
                state.currentUrl = STAGING + '/learn'
                const loginRoute = {
                  request: () => ({ url: () => STAGING + '/api/users/login', method: () => 'POST' }),
                  fetch: async () => ({
                    status: () => 200,
                    headers: () => ({ 'set-cookie': 'payload-token=AbC123; Path=/; HttpOnly' }),
                  }),
                  fulfill: async () => {},
                  abort: async () => {},
                }
                await state.routeHandler(loginRoute)
              },
            }),
          }
        },
      }
      return {
        request: { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}), json: async () => ({ user: { email: TEST_EMAIL, role: 'admin', testUser: true, disabled: false } }) }) },
        cookies: async () => [{ name: 'payload-token', value: 'synthetic' }],
        newPage: async () => page,
        route: async (pattern, handler) => { state.routeHandler = handler },
        addInitScript: async () => {},
        addCookies: async () => {},
        close: async () => {},
      }
    }
    const ok = await vb.runVisualBaselineCase({
      browser: {
        newContext: async (options) => { const ctx = makeContext(options); contexts.push(ctx); return ctx },
        close: async () => {},
      },
      installNetworkGuard: async () => {},
      record: (record) => records.push(record),
      note: () => {},
      redact: () => { throw new Error('redact must not be called for records') },
      baseUrl: STAGING, outDir: testOutDir, target: 'staging',
      email: TEST_EMAIL, password: 'synthetic-password',
      expectedLearnerId: 2,
      adminCredentialLoader: () => ({ ok: true, email: TEST_EMAIL, password: 'synthetic-admin-password' }),
    })
    assert.equal(ok, true)
    assert.equal(records.length, vb.buildMatrix().length)
    assert.equal(new Set(records.map((record) => record.name)).size, records.length)
    assert.ok(records.every((record) => record.ok === true))
    assert.ok(manifest)
    assert.equal(manifest.captures.length, 48)
    assert.equal(manifest.stagingCommitSha, sha)
    assert.ok(manifest.captures.every((capture) => capture.stagingCommitSha === sha))
    assert.ok(manifest.captures.every((capture) => capture.guardBlocked === 0))
  } finally {
    if (savedSha === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = savedSha
    fs.mkdirSync = savedFs.mkdirSync
    fs.writeFileSync = savedFs.writeFileSync
    fs.readFileSync = savedFs.readFileSync
  }
})

test('a second signed-out newPage failure after first capture keeps 48 unique cells and preserves first success', async () => {
  const sha = 'd7ebe15a2b5d00ddaa25149117e9d9cc6232f402'
  const savedSha = process.env.STAGING_COMMIT_SHA
  const savedFs = { mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync, readFileSync: fs.readFileSync }
  process.env.STAGING_COMMIT_SHA = sha
  let manifest = null
  fs.mkdirSync = () => {}
  fs.writeFileSync = (file, body) => {
    if (String(file).endsWith('manifest.json')) manifest = JSON.parse(body)
  }
  fs.readFileSync = (file) => String(file).includes('baseline/') ? pngBytes() : savedFs.readFileSync(file)
  try {
    const records = []
    let contextIndex = 0
    const makeContext = (options, failSecondNewPage = false) => {
      const state = { theme: options.colorScheme || 'light', currentUrl: 'about:blank', routeHandler: null, newPageCount: 0 }
      const postResponse = {
        status: () => 200, url: () => STAGING + '/api/users/login',
        request: () => ({ method: () => 'POST' }),
        json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
      }
      const learnResponse = {
        status: () => 200, url: () => STAGING + '/learn',
        request: () => ({ method: () => 'GET' }),
      }
      const makePage = () => ({
        goto: async (url) => { state.currentUrl = String(url); return { status: () => 200 } },
        url: () => state.currentUrl,
        waitForLoadState: async () => {},
        waitForFunction: async () => ({ dispose: async () => {} }),
        waitForResponse: async (predicate) => predicate(postResponse) ? postResponse : (predicate(learnResponse) ? learnResponse : null),
        waitForURL: async () => {},
        waitForTimeout: async () => {
          const u = new URL(state.currentUrl)
          if (u.pathname === '/learn/4242' && !u.searchParams.has('lesson')) {
            state.currentUrl = `${STAGING}/learn/4242?lesson=77`
          }
        },
        screenshot: async () => pngBytes(),
        on: () => {},
        close: async () => {},
        evaluate: async (fn) => {
          if (fn === vb.snapshotInPage) {
            const u = new URL(state.currentUrl)
            return {
              ...makeSnapshot({
                finalUrl: state.currentUrl,
                applied: state.theme,
                stored: state.theme,
                cookie: state.theme,
                backgroundChain: state.theme === 'dark' ? ['rgb(16, 27, 24)'] : ['rgb(255, 255, 255)'],
                adminScreen: u.pathname.startsWith('/admin') ? 'login' : 'unknown',
              }),
            }
          }
          if (fn === q2b.Q2B_discoverVideoCourse) return { id: '4242', source: 'test-video-card' }
          return null
        },
        locator: (selector) => {
          if (selector !== 'form:has(input[type=password], input[name=password])') return mockPage().locator(selector)
          return {
            count: async () => 1,
            locator: () => ({
              fill: async () => {},
              click: async () => {
                state.currentUrl = STAGING + '/learn'
                const loginRoute = {
                  request: () => ({ url: () => STAGING + '/api/users/login', method: () => 'POST' }),
                  fetch: async () => ({
                    status: () => 200,
                    headers: () => ({ 'set-cookie': 'payload-token=AbC123; Path=/; HttpOnly' }),
                  }),
                  fulfill: async () => {},
                  abort: async () => {},
                }
                await state.routeHandler(loginRoute)
              },
            }),
          }
        },
      })
      return {
        request: { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) },
        newPage: async () => {
          state.newPageCount += 1
          if (failSecondNewPage && state.newPageCount === 2) throw new Error('synthetic newPage failure')
          return makePage()
        },
        route: async (pattern, handler) => { state.routeHandler = handler },
        addInitScript: async () => {},
        addCookies: async () => {},
        close: async () => {},
      }
    }
    const ok = await vb.runVisualBaselineCase({
      browser: {
        newContext: async (options) => {
          const idx = contextIndex++
          // First context is signed-out 390-light; fail only its second page creation.
          return makeContext(options, idx === 0)
        },
        close: async () => {},
      },
      installNetworkGuard: async () => {},
      record: (record) => records.push(record),
      note: () => {},
      redact: () => { throw new Error('redact must not be called for records') },
      baseUrl: STAGING, outDir: testOutDir, target: 'staging',
      email: TEST_EMAIL, password: 'synthetic-password',
      expectedLearnerId: 2,
      adminCredentialLoader: () => ({ ok: false, reason: 'admin-credentials-missing' }),
    })
    assert.equal(ok, false)
    assert.equal(records.length, vb.buildMatrix().length)
    assert.equal(records.length, 48)
    const keys = records.map((record) => `${record.raw.pageKey}|${record.raw.width}|${record.raw.requestedTheme}`)
    assert.equal(new Set(keys).size, 48)
    assert.equal(new Set(records.map((record) => record.name)).size, records.length)
    // First signed-out 390-light capture succeeded and must be preserved (no duplicate/overwrite).
    const first = records.find((record) => record.raw.pageKey === 'signed-out-home' && record.raw.width === 390 && record.raw.requestedTheme === 'light')
    assert.ok(first)
    assert.equal(first.ok, true)
    assert.deepEqual(first.raw.reasons, [])
    // Exactly the failed second page creation becomes a single capture-error cell.
    const failed = records.filter((record) => record.raw.auth === 'signed-out' && record.raw.width === 390 && record.raw.requestedTheme === 'light' && record.ok === false)
    assert.equal(failed.length, 1)
    assert.notEqual(failed[0].raw.pageKey, 'signed-out-home')
    assert.ok(failed[0].raw.reasons.some((reason) => reason.startsWith('capture-error:generic')))
    assert.ok(manifest)
    assert.equal(manifest.captures.length, 48)
    assert.equal(manifest.stagingCommitSha, sha)
    assert.equal(new Set(manifest.captures.map((c) => `${c.pageKey}|${c.width}|${c.requestedTheme}`)).size, 48)
  } finally {
    if (savedSha === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = savedSha
    fs.mkdirSync = savedFs.mkdirSync
    fs.writeFileSync = savedFs.writeFileSync
    fs.readFileSync = savedFs.readFileSync
  }
})

test('a staging run with no full SHA refuses before any browser context is opened', async () => {
  const saved = { mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync, sha: process.env.STAGING_COMMIT_SHA }
  delete process.env.STAGING_COMMIT_SHA
  const records = []
  let contexts = 0
  fs.mkdirSync = () => {}
  fs.writeFileSync = (file, body) => {
    if (String(file).endsWith('manifest.json')) {
      const manifest = JSON.parse(body)
      assert.equal(manifest.stagingCommitSha, null)
      assert.equal(manifest.commitShaRequired, true)
      assert.equal(manifest.commitShaSource, 'missing-required')
      assert.equal(manifest.captures.length, 0)
    }
  }
  try {
    const ok = await vb.runVisualBaselineCase({
      browser: { newContext: async () => { contexts++; throw new Error('must not open a context') }, close: async () => {} },
      installNetworkGuard: async () => {},
      record: (record) => records.push(record),
      note: () => {},
      redact: () => { throw new Error('unused') },
      baseUrl: STAGING, outDir: testOutDir, target: 'staging',
      email: TEST_EMAIL, password: 'synthetic-password',
      expectedLearnerId: 2,
    })
    assert.equal(ok, false)
    assert.equal(contexts, 0)
    assert.deepEqual(records.map((record) => record.name), ['visual baseline commit guard'])
  } finally {
    if (saved.sha === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = saved.sha
    fs.mkdirSync = saved.mkdirSync
    fs.writeFileSync = saved.writeFileSync
  }
})

test('admin coverage preserves denial and adds four mandatory dashboard cells', () => {
  const admin = vb.PAGE_SPECS.find((spec) => spec.pageKey === 'signed-in-admin-access')
  assert.equal(admin.routeTemplate, '/admin')
  assert.equal(admin.expectedPaths[0], '/admin')
  assert.ok(admin.expectedPaths.includes('/admin/login'))
  const dashboard = vb.buildMatrix().filter((entry) => entry.pageKey === 'admin-dashboard')
  assert.equal(dashboard.length, 4)
  assert.ok(dashboard.every((entry) => entry.auth === 'admin' && entry.requiresAdminDashboard))
  const manifest = vb.buildManifest()
  assert.equal(manifest.gaps.filter((gap) => gap.na === true && gap.fails === false).length, 0)
})

test('resolved route validation rejects wrong course, wrong lesson, lesson-less and off-origin finals', () => {
  const expectedLesson = ['/learn/{id}?lesson={id}']
  const expectedCourse = ['/learn/{id}', '/learn/{id}?lesson={id}']
  assert.deepEqual(vb.validateResolvedRoute({
    finalUrl: `${STAGING}/learn/4242?lesson=77`, expectedPaths: expectedCourse,
    resolvedCourseId: '4242', resolvedLessonId: '77', baseOrigin: STAGING,
  }), { ok: true, reasons: [] })
  const wrong = vb.validateResolvedRoute({
    finalUrl: `${STAGING}/learn/999?lesson=888`, expectedPaths: expectedCourse,
    resolvedCourseId: '4242', resolvedLessonId: '77', baseOrigin: STAGING,
  })
  assert.deepEqual(wrong.reasons, ['wrong-course', 'wrong-lesson'])
  const missingLesson = vb.validateResolvedRoute({
    finalUrl: `${STAGING}/learn/4242`, expectedPaths: expectedLesson,
    resolvedCourseId: '4242', resolvedLessonId: '77', baseOrigin: STAGING,
  })
  assert.ok(missingLesson.reasons.includes('wrong-route'))
  assert.ok(missingLesson.reasons.includes('lesson-missing'))
  assert.ok(vb.validateResolvedRoute({
    finalUrl: `${STAGING}/learn/17530?lesson=77`, expectedPaths: expectedLesson,
    resolvedCourseId: '17530', resolvedLessonId: '77', baseOrigin: STAGING,
  }).reasons.includes('forbidden-course'))
  assert.ok(vb.validateResolvedRoute({
    finalUrl: 'https://gameofcreation.tech/learn/4242?lesson=77', expectedPaths: expectedLesson,
    resolvedCourseId: '4242', resolvedLessonId: '77', baseOrigin: STAGING,
  }).reasons.includes('off-origin-final'))
})

test('a wrong resolved course/lesson fails after redaction and never leaks raw ids', async () => {
  const entry = entryFor('signed-in-video-lesson')
  const page = mockPage({ snapshot: makeSnapshot({ finalUrl: `${STAGING}/learn/999?lesson=888` }) })
  const checked = await vb.buildCapture({
    page, response: { status: () => 200 },
    entry: { ...entry, routeTemplate: '/learn/{id}?lesson={id}', navigateUrl: `${STAGING}/learn/4242?lesson=77`, resolvedCourseId: '4242', resolvedLessonId: '77' },
    expectedEmail: TEST_EMAIL, outDir: testOutDir, screenshotKind: 'fullPage',
    consoleErrorCount: () => 0, q2b, screenshotBytes: pngBytes(), baseOrigin: STAGING,
  })
  vb.finalizeCaptures([checked])
  assert.ok(checked.reasons.includes('wrong-course'))
  assert.ok(checked.reasons.includes('wrong-lesson'))
  assert.equal(checked.gap, 'wrong-course')
  assert.equal(checked.ok, false)
  assert.equal(checked.finalPath, '/learn/{id}?lesson={id}')
  const serialized = JSON.stringify(checked)
  assert.ok(!serialized.includes('/learn/999'))
  assert.ok(!serialized.includes('lesson=888'))
})

test('admin data-theme and OS color-scheme are verified like learner data-light/data-dark', () => {
  const payloadLight = vmSnapshot({ attrs: ['data-theme'], attrValues: { 'data-theme': 'light' }, colorScheme: 'dark' })
  assert.equal(payloadLight.applied, 'light')
  assert.equal(payloadLight.themeMechanism, 'payload-data-theme')
  const payloadDark = vmSnapshot({ attrs: ['data-theme'], attrValues: { 'data-theme': 'dark' }, colorScheme: 'light' })
  assert.equal(payloadDark.applied, 'dark')
  assert.equal(payloadDark.themeMechanism, 'payload-data-theme')
  const payloadAuto = vmSnapshot({ attrs: ['data-theme'], attrValues: { 'data-theme': 'auto' }, prefersDark: true })
  assert.equal(payloadAuto.applied, 'dark')
  assert.equal(payloadAuto.themeMechanism, 'payload-data-theme-auto')
  const osDark = vmSnapshot({ attrs: [], prefersDark: true })
  assert.equal(osDark.applied, 'dark')
  assert.equal(osDark.themeMechanism, 'color-scheme')
  assert.equal(vmSnapshot({}).themeMechanism, 'learner-attributes')
})

test('color inventory scans the whole visible page, deduplicates and includes gradients and SVG fills', () => {
  const elements = []
  for (let i = 0; i < 45; i++) {
    const el = fakeElement('p', `PRIVATE_TEXT_${i}`)
    el.__style = {
      display: 'block', visibility: 'visible',
      backgroundColor: 'rgb(250, 250, 250)', color: 'rgb(20, 20, 20)',
      borderTopColor: 'rgb(20, 20, 20)',
    }
    elements.push(el)
  }
  const late = fakeElement('svg', 'LATE_PRIVATE_TEXT')
  late.__style = {
    display: 'block', visibility: 'visible',
    backgroundColor: 'rgb(250, 250, 250)',
    backgroundImage: 'linear-gradient(90deg, rgb(1, 2, 3), rgb(4, 5, 6))',
    color: 'rgb(20, 20, 20)', borderTopColor: 'rgb(20, 20, 20)',
    fill: 'rgb(7, 8, 9)', stroke: 'none',
  }
  elements.push(late)
  const snapshot = vmSnapshot({ extraElements: elements })
  const colors = new Map(snapshot.designColors.map((entry) => [entry.color, entry]))
  assert.ok(colors.has('rgb(250, 250, 250)'), 'element 45 must be scanned, not truncated at 40')
  assert.ok(colors.has('rgb(1, 2, 3)'))
  assert.ok(colors.has('rgb(4, 5, 6)'))
  assert.ok(colors.has('rgb(7, 8, 9)'))
  assert.ok(colors.get('rgb(1, 2, 3)').properties.includes('background-image'))
  assert.ok(colors.get('rgb(7, 8, 9)').properties.includes('fill'))
  assert.ok(!colors.has('none') && !colors.has('transparent'))
  assert.ok(snapshot.designColors.length <= 8, 'colors must be deduplicated')
  assert.equal(snapshot.bodyBackground, 'rgb(255, 255, 255)')
  assert.equal(snapshot.bodyTextColor, 'rgb(0, 0, 0)')
  assert.ok(!JSON.stringify(snapshot.designColors).includes('PRIVATE_TEXT'))
})

test('login POST Set-Cookie is copied into the browser context without logging cookie details', async () => {
  assert.deepEqual(vb.parseSetCookies('a=1; Path=/, payload-token=AbC123; Expires=Wed, 21 Oct 2015 07:28:00 GMT; HttpOnly; Secure; SameSite=Lax').map((cookie) => cookie.name), ['a', 'payload-token'])
  const secure = vb.parseSetCookies('payload-token=AbC123; Expires=Wed, 21 Oct 2015 07:28:00 GMT; HttpOnly; Secure; SameSite=Lax')[0]
  assert.equal(secure.value, 'AbC123')
  assert.equal(secure.httpOnly, true)
  assert.equal(secure.secure, true)
  assert.equal(secure.sameSite, 'Lax')

  const h = guardHarness()
  h.install()
  const loginResponse = {
    status: () => 200,
    headers: () => ({ 'set-cookie': 'payload-token=AbC123; Path=/; HttpOnly; Secure; SameSite=Lax' }),
  }
  const route = h.makeRoute(`${STAGING}/api/users/login`, 'POST', loginResponse)
  await h.handler(route)
  assert.deepEqual(route.actions.map((action) => action.kind), ['fetch', 'fulfill'])
  assert.equal(h.state.loginPosts, 1)
  assert.equal(h.state.loginStatus, 200)
  assert.equal(h.state.sessionCookiePresent, true)
  assert.equal(h.addedCookies.length, 1)
  assert.equal(h.addedCookies[0].name, 'payload-token')
  assert.equal(h.addedCookies[0].value, 'AbC123')
  assert.equal(h.addedCookies[0].url, STAGING + '/')
  assert.ok(!JSON.stringify(h.notes).includes('AbC123'))
  assert.equal(h.state.blocked, 0)

  const refused = guardHarness()
  refused.install()
  const redirectRoute = refused.makeRoute(`${STAGING}/api/users/login`, 'POST', refused.redirect('/learn', 307))
  await refused.handler(redirectRoute)
  assert.deepEqual(redirectRoute.actions.map((action) => action.kind), ['fetch', 'abort'])
  assert.equal(refused.state.blocked, 1)
  assert.equal(refused.state.redirectsRefused, 1)
  assert.equal(refused.state.sessionCookiePresent, false)
})

test('login succeeds when POST 200 and explicit safe GET /learn is 200 even if auto learn redirect was aborted by guard', async () => {
  const notes = []
  const gotoUrls = []
  const page = mockPage({ gotoUrls, snapshot: makeSnapshot() })
  page.locator = (selector) => {
    assert.equal(selector, 'form:has(input[type=password], input[name=password])')
    return {
      count: async () => 1,
      locator: () => ({ fill: async () => {}, click: async () => {} }),
    }
  }
  const postResponse = {
    status: () => 200, url: () => STAGING + '/api/users/login',
    request: () => ({ method: () => 'POST' }),
    json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
  }
  page.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
  page.url = () => STAGING + '/learn'
  const state = vb.createGuardState()
  state.loginPosts = 1
  state.loginStatus = 200
  // Simulates the app's automatic GET /learn 3xx being refused by our guard.
  state.redirectsRefused = 1
  state.redirectAborted = { status: 302, source: '/learn', destination: '/login', allowedDestination: true }
  const ctx = { cookies: async () => [{ name: 'payload-token', value: 'synthetic' }] }
  const requestContext = { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) }
  const diagnostics = await vb.loginViaRealForm(
    page, ctx, requestContext, STAGING, STAGING,
    TEST_EMAIL, 'synthetic-password', 'vb:test', (line) => notes.push(line), state, 2,
  )
  assert.equal(diagnostics.ok, true)
  assert.equal(diagnostics.finalStatus, 200)
  assert.equal(diagnostics.finalPath, '/learn')
  assert.deepEqual(gotoUrls, [STAGING + '/login?next=/learn', STAGING + '/learn'])
  assert.ok(!JSON.stringify(notes).includes('synthetic'))
})

test('login recovers once from exact navigation-abort transient after allowed redirect refusal, not on unrelated errors', async () => {
  // Positive: exact abort case with prior allowed redirect -> one safe recovery GET.
  const notes = []
  const gotoUrls = []
  let learnGotoCount = 0
  const page = mockPage({ gotoUrls, snapshot: makeSnapshot() })
  page.locator = (selector) => {
    assert.equal(selector, 'form:has(input[type=password], input[name=password])')
    return { count: async () => 1, locator: () => ({ fill: async () => {}, click: async () => {} }) }
  }
  const postResponse = {
    status: () => 200, url: () => STAGING + '/api/users/login',
    request: () => ({ method: () => 'POST' }),
    json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
  }
  page.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
  page.url = () => STAGING + '/learn'
  page.goto = async (target) => {
    gotoUrls.push(target)
    if (String(target) === STAGING + '/learn') {
      learnGotoCount++
      if (learnGotoCount === 1) throw new Error('net::ERR_ABORTED at https://course-hub-private-preview.onrender.com/learn')
    }
    return { status: () => 200 }
  }
  const state = vb.createGuardState()
  state.loginPosts = 1
  state.loginStatus = 200
  state.redirectsRefused = 1
  state.redirectAborted = { status: 302, source: '/learn', destination: '/login', allowedDestination: true }
  const ctx = { cookies: async () => [{ name: 'payload-token', value: 'synthetic' }] }
  const requestContext = { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) }
  const diagnostics = await vb.loginViaRealForm(
    page, ctx, requestContext, STAGING, STAGING,
    TEST_EMAIL, 'synthetic-password', 'vb:test', (line) => notes.push(line), state, 2,
  )
  assert.equal(diagnostics.ok, true)
  assert.equal(diagnostics.finalStatus, 200)
  assert.equal(diagnostics.finalPath, '/learn')
  // One login goto + one failed learn goto + one recovered learn goto = 3; only one extra safe GET recovery.
  assert.deepEqual(gotoUrls, [STAGING + '/login?next=/learn', STAGING + '/learn', STAGING + '/learn'])
  assert.equal(learnGotoCount, 2)
  assert.ok(!JSON.stringify(notes).includes('synthetic'))
  assert.ok(!notes.join('\n').includes('ERR_ABORTED'), 'raw abort message must not be logged')

  // Negative: prior refused redirect exists but unrelated errors must NOT be recovered.
  const unrelated = [
    Object.assign(new TypeError('cannot read property x of undefined'), {}),
    Object.assign(new ReferenceError('missing is not defined'), {}),
    Object.assign(new Error('some generic playwright failure'), {}),
    Object.assign(new Error('preflight'), { code: 'navigation-refused' }),
  ]
  for (const thrown of unrelated) {
    const gotoUrls2 = []
    let learnGotoCount2 = 0
    const page2 = mockPage({ gotoUrls: gotoUrls2, snapshot: makeSnapshot() })
    page2.locator = () => ({ count: async () => 1, locator: () => ({ fill: async () => {}, click: async () => {} }) })
    page2.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
    page2.url = () => STAGING + '/learn'
    page2.goto = async (target) => {
      gotoUrls2.push(target)
      if (String(target) === STAGING + '/learn') { learnGotoCount2++; throw thrown }
      return { status: () => 200 }
    }
    const state2 = vb.createGuardState()
    state2.loginPosts = 1
    state2.loginStatus = 200
    state2.redirectsRefused = 1
    state2.redirectAborted = { status: 302, source: '/learn', destination: '/login', allowedDestination: true }
    const ctx2 = { cookies: async () => [{ name: 'payload-token', value: 'synthetic' }] }
    const req2 = { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) }
    await assert.rejects(() => vb.loginViaRealForm(page2, ctx2, req2, STAGING, STAGING, TEST_EMAIL, 'pw', 'vb:test', () => {}, state2, 2))
    assert.equal(learnGotoCount2, 1, `must not retry for ${thrown.name}:${thrown.message}:${String(thrown.code || '')}`)
  }

  // Negative: abort-shaped error but redirect record is missing / not allowed / no recorded source.
  for (const badState of [
    (() => { const s = vb.createGuardState(); s.redirectsRefused = 1; s.redirectAborted = null; return s })(),
    (() => { const s = vb.createGuardState(); s.redirectsRefused = 1; s.redirectAborted = { status: 302, source: '/learn', destination: '/login', allowedDestination: false }; return s })(),
    (() => { const s = vb.createGuardState(); s.redirectsRefused = 1; s.redirectAborted = { status: 302, source: '', destination: '/login', allowedDestination: true }; return s })(),
  ]) {
    const gotoUrls3 = []
    let learnGotoCount3 = 0
    const page3 = mockPage({ gotoUrls: gotoUrls3, snapshot: makeSnapshot() })
    page3.locator = () => ({ count: async () => 1, locator: () => ({ fill: async () => {}, click: async () => {} }) })
    page3.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
    page3.url = () => STAGING + '/learn'
    page3.goto = async (target) => {
      gotoUrls3.push(target)
      if (String(target) === STAGING + '/learn') { learnGotoCount3++; throw new Error('net::ERR_ABORTED') }
      return { status: () => 200 }
    }
    badState.loginPosts = 1
    badState.loginStatus = 200
    const ctx3 = { cookies: async () => [{ name: 'payload-token', value: 'synthetic' }] }
    const req3 = { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) }
    await assert.rejects(() => vb.loginViaRealForm(page3, ctx3, req3, STAGING, STAGING, TEST_EMAIL, 'pw', 'vb:test', () => {}, badState, 2))
    assert.equal(learnGotoCount3, 1, 'must not retry without valid allowed redirect record')
  }
})

test('login fails when explicit /learn navigation returns non-200 or wrong route', async () => {
  const makePage = (finalUrl, gotoStatus) => {
    const gotoUrls = []
    const page = mockPage({ gotoUrls, snapshot: makeSnapshot() })
    page.locator = () => ({ count: async () => 1, locator: () => ({ fill: async () => {}, click: async () => {} }) })
    const postResponse = {
      status: () => 200, url: () => STAGING + '/api/users/login',
      request: () => ({ method: () => 'POST' }),
      json: async () => ({ user: { email: TEST_EMAIL, role: 'learner', id: 2 } }),
    }
    page.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
    page.url = () => finalUrl
    page.goto = async (target) => { gotoUrls.push(target); return { status: () => gotoStatus } }
    return page
  }

  // Non-200 final response.
  const notes1 = []
  const state1 = vb.createGuardState(); state1.loginPosts = 1; state1.loginStatus = 200
  const ctx = { cookies: async () => [{ name: 'payload-token', value: 'synthetic' }] }
  const requestContext = { get: async () => ({ status: () => 200, ok: () => true, headers: () => ({}) }) }
  await assert.rejects(() => vb.loginViaRealForm(
    makePage(STAGING + '/learn', 503), ctx, requestContext, STAGING, STAGING,
    TEST_EMAIL, 'pw', 'vb:test', (line) => notes1.push(line), state1, 2,
  ), (err) => err.code === 'login-setup:authenticated-page-missing')
  assert.ok(notes1.some((line) => line.includes('stage=authenticated-page') && line.includes('finalStatus=503')))

  // Wrong final route (200 but not /learn).
  const notes2 = []
  const state2 = vb.createGuardState(); state2.loginPosts = 1; state2.loginStatus = 200
  await assert.rejects(() => vb.loginViaRealForm(
    makePage(STAGING + '/login', 200), ctx, requestContext, STAGING, STAGING,
    TEST_EMAIL, 'pw', 'vb:test', (line) => notes2.push(line), state2, 2,
  ), (err) => err.code === 'login-setup:authenticated-final-path')
  assert.ok(notes2.some((line) => line.includes('stage=authenticated-page')))
})

test('login refuses unknown/wrong identity before captures (staging requires known test identity)', async () => {
  const make = (json) => {
    const notes = []
    const gotoUrls = []
    const page = mockPage({ gotoUrls, snapshot: makeSnapshot() })
    page.locator = () => ({ count: async () => 1, locator: () => ({ fill: async () => {}, click: async () => {} }) })
    const postResponse = {
      status: () => 200, url: () => STAGING + '/api/users/login',
      request: () => ({ method: () => 'POST' }),
      json: async () => json,
    }
    page.waitForResponse = async (predicate) => (predicate(postResponse) ? postResponse : null)
    page.url = () => STAGING + '/login'
    const state = vb.createGuardState(); state.loginPosts = 1; state.loginStatus = 200
    const ctx = { cookies: async () => [{ name: 'payload-token', value: 'synthetic' }] }
    const requestContext = { get: async () => ({ status: () => 404, ok: () => false, headers: () => ({}) }) }
    return { page, ctx, requestContext, state, notes, gotoUrls }
  }

  // Wrong email.
  const wrongEmail = make({ user: { email: 'other@example.invalid', role: 'learner', id: 2 } })
  await assert.rejects(() => vb.loginViaRealForm(wrongEmail.page, wrongEmail.ctx, wrongEmail.requestContext, STAGING, STAGING,
    TEST_EMAIL, 'pw', 'vb:test', (l) => wrongEmail.notes.push(l), wrongEmail.state, 2),
    (err) => err.code === 'login-setup:identity-email')
  assert.ok(wrongEmail.notes.some((l) => l.includes('identityEmailMatch=false')))
  assert.ok(!wrongEmail.gotoUrls.includes(STAGING + '/learn'))

  // Wrong role.
  const wrongRole = make({ user: { email: TEST_EMAIL, role: 'admin', id: 2 } })
  await assert.rejects(() => vb.loginViaRealForm(wrongRole.page, wrongRole.ctx, wrongRole.requestContext, STAGING, STAGING,
    TEST_EMAIL, 'pw', 'vb:test', (l) => wrongRole.notes.push(l), wrongRole.state, 2),
    (err) => err.code === 'login-setup:identity-role')
  assert.ok(wrongRole.notes.some((l) => l.includes('identityRoleLearner=false')))

  // Wrong staging id.
  const wrongId = make({ user: { email: TEST_EMAIL, role: 'learner', id: 999 } })
  await assert.rejects(() => vb.loginViaRealForm(wrongId.page, wrongId.ctx, wrongId.requestContext, STAGING, STAGING,
    TEST_EMAIL, 'pw', 'vb:test', (l) => wrongId.notes.push(l), wrongId.state, 2),
    (err) => err.code === 'login-setup:identity-id')
  assert.ok(wrongId.notes.some((l) => l.includes('identityIdMatch=false')))

  // Missing identity and /api/users/me unusable.
  const missing = make({ ok: true })
  await assert.rejects(() => vb.loginViaRealForm(missing.page, missing.ctx, missing.requestContext, STAGING, STAGING,
    TEST_EMAIL, 'pw', 'vb:test', (l) => missing.notes.push(l), missing.state, 2),
    (err) => String(err.code).startsWith('login-setup:identity-'))
  assert.ok(missing.notes.some((l) => l.includes('identityOk=false')))
})

test('guard forwards request headers in memory to route.fetch and never logs secrets', async () => {
  const seen = []
  // custom install to capture fetch opts
  let handler = null
  const notes = []
  const state = vb.createGuardState()
  await vb.installBaselineGuard({
    route: async (_pattern, fn) => { handler = fn },
    addCookies: async () => {},
  }, 'vb:test', STAGING, (line) => notes.push(line), state)
  const route = {
    request: () => ({
      url: () => STAGING + '/learn',
      method: () => 'GET',
      allHeaders: async () => ({ cookie: 'payload-token=secret; a=b', accept: 'text/html' }),
    }),
    fetch: async (opts) => { seen.push(opts); return { status: () => 200, headers: () => ({}) } },
    fulfill: async () => ({ fulfilled: true }),
    abort: async () => ({ aborted: true }),
  }
  await handler(route)
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].headers, { cookie: 'payload-token=secret; a=b', accept: 'text/html' })
  assert.equal(seen[0].maxRedirects, 0)
  assert.ok(!JSON.stringify(notes).includes('payload-token=secret'))
  assert.ok(!JSON.stringify(notes).includes('secret'))
})


test('current staging excludes exactly the source-gated synthetic previews and keeps every other page active', () => {
  const excluded = new Map(vb.EXCLUDED_ROUTES.map((entry) => [entry.routeTemplate, entry.reason]))
  assert.equal(excluded.size, vb.EXCLUDED_ROUTES.length)
  assert.deepEqual([...excluded.keys()].sort(), [
    '/courses/dmama-haya', '/learn/preview', '/learn/preview/dmama-haya',
    '/login/test', '/courses/masa-banishima/screening/stop', '/courses/masa-banishima/welcome',
    '/courses/[slug]/interest', '/learn/[courseId]/survey', '/learn/[courseId]/[lessonId]',
    '/learn/preview/dmama-haya?step=lesson',
  ].sort())
  assert.match(excluded.get('/courses/dmama-haya'), /local development.*explicit local flag.*loopback.*intentionally unavailable/)
  for (const route of ['/learn/preview', '/learn/preview/dmama-haya']) {
    assert.match(excluded.get(route), /requirePrivatePreview.*older tdspace demo service\/host.*current staging is outside/)
  }
  const matrix = vb.buildMatrix()
  assert.equal(vb.PAGE_SPECS.length, 12)
  assert.equal(matrix.length, 48)
  for (const route of ['/courses/dmama-haya', '/learn/preview', '/learn/preview/dmama-haya']) {
    assert.equal(matrix.some((entry) => entry.routeTemplate === route), false)
  }
  const manifest = vb.buildManifest({ captures: [], timestamp: 'synthetic', stagingCommitSha: null })
  assert.deepEqual(manifest.exclusions, vb.EXCLUDED_ROUTES)
})


test('optional unavailable policy remains a failing explicit gap for callers that request it', () => {
  const result = vb.evaluateCapture({
    status: 404, finalPath: '/synthetic-preview', requestedPath: '/synthetic-preview',
    expectedPaths: ['/synthetic-preview'], appliedTheme: 'light', requestedTheme: 'light',
    storedTheme: 'light', cookieTheme: 'light', horizontalOverflow: false,
    png: { ok: true, nonBlank: true }, luminanceDirectionValue: 'light-gt-dark', optionalUnavailable: true,
  })
  assert.equal(result.ok, false)
  assert.ok(result.reasons.includes('unexpected-status'))
  assert.ok(result.reasons.includes('unavailable-page'))
  assert.match(result.gap, /^unavailable-page:/)
})

test('generic masks on arbitrary pages reach the only disk write as approved bytes; refusals write nothing', async () => {
  const savedWrite = fs.writeFileSync
  const writes = []
  fs.writeFileSync = (file, bytes) => writes.push({ file, bytes })
  try {
    for (const pageKey of ['signed-out-login', 'signed-out-home', 'signed-out-landing', 'signed-out-screening', 'signed-in-account']) {
      const page = mockPage({ snapshot: makeSnapshot({ identity: { nameDisplayed: true, matches: false } }) })
      const locator = { evaluateAll: async () => [{ x: 1, y: 1, width: 20, height: 20 }], filter: () => locator, locator: () => locator }
      page.locator = () => locator
      const masked = pngBytes()
      page.screenshot = async (options) => {
        assert.equal('path' in options, false)
        assert.equal(options.maskColor, '#000000')
        assert.equal(options.mask.length, 7)
        return masked
      }
      const capture = await captureFrom({ page, entry: entryFor(pageKey), bytes: null })
      assert.equal(capture.masking.status, 'masked')
      assert.deepEqual(capture.preReasons, [])
      assert.equal(capture.png.ok, true)
      assert.equal(writes.at(-1).bytes, masked)
      const count = writes.length
      const injected = await captureFrom({ page, entry: entryFor(pageKey), bytes: pngBytes() })
      assert.equal(injected.screenshot, null)
      assert.equal(writes.length, count)
      const missing = await captureFrom({ page: mockPage({ snapshot: makeSnapshot({ pii: { publicNameRendered: true, unexpectedEmails: 0 } }) }), entry: entryFor(pageKey), bytes: null })
      assert.equal(missing.screenshot, null)
      assert.equal(writes.length, count)
      const unexpected = await captureFrom({ page: mockPage({ snapshot: makeSnapshot({ pii: { unexpectedEmails: 1 } }) }), entry: entryFor(pageKey), bytes: null })
      assert.equal(unexpected.screenshot, null)
      assert.equal(writes.length, count)
    }
  } finally { fs.writeFileSync = savedWrite }
})

test('document titles are omitted inside the browser before report serialization', () => {
  // vmSnapshot's document has a nonempty title; no DOM title reaches Node.
  assert.equal(vmSnapshot({ guideName: 'Synthetic Marker' }).title, '')
})

test('disk permission failure produces a safe failed cell without a screenshot path', async () => {
  const savedWrite = fs.writeFileSync
  fs.writeFileSync = () => { throw Object.assign(new Error('permission denied SYNTHETIC_PRIVATE_TEXT'), { code: 'EACCES' }) }
  try {
    const page = mockPage({ snapshot: makeSnapshot() })
    const capture = await vb.capturePage({
      ctx: mockCtx({ page }), entry: entryFor('signed-out-login'),
      baseUrl: STAGING, baseOrigin: STAGING, expectedEmail: TEST_EMAIL, outDir: testOutDir,
      screenshotKind: 'fullPage', note: () => {}, scope: 'vb:test', screenshotBytes: pngBytes(),
    })
    assert.equal(capture.screenshot, null)
    assert.equal(capture.ok, false)
    assert.ok(capture.reasons.includes('capture-error:generic'))
    assert.ok(!JSON.stringify(capture).includes('SYNTHETIC_PRIVATE_TEXT'))
  } finally { fs.writeFileSync = savedWrite }
})


test('manifest describes account name masking without the obsolete demo-name requirement', () => {
  const manifest = vb.buildManifest()
  const accountPages = manifest.pages.filter((page) => page.pageKey === 'signed-in-account')
  assert.equal(accountPages.length, 4)
  assert.ok(accountPages.every((page) => /names are masked before screenshot persistence/.test(page.reason)))
  assert.ok(manifest.pages.every((page) => !Object.hasOwn(page, 'requiresDemoViewerName')))
  assert.ok(vb.PAGE_SPECS.every((page) => !Object.hasOwn(page, 'requiresDemoViewerName')))
})

test('shared readiness wait uses a bounded condition and sanitizes failures', async () => {
  const calls = []
  await vb.waitForCaptureReady({ waitForFunction: async (...args) => {
    calls.push(args)
    return { dispose: async () => calls.push('disposed') }
  } }, 'dark', 1234)
  assert.deepEqual(calls, [[vb.captureReadyInPage, 'dark', { timeout: 1234, polling: 'raf' }], 'disposed'])
  await assert.rejects(vb.waitForCaptureReady({ waitForFunction: async () => { throw Error('PRIVATE_FIXTURE') } }, 'light'),
    { code: 'readiness-timeout', message: 'readiness-timeout' })
  assert.equal(vb.safeCaptureErrorReason({ code: 'readiness-timeout' }), 'capture-error:readiness-timeout')
})

test('readiness failure stops the shared capture before snapshot, masking or persistence', async () => {
  const page = mockPage({ snapshot: makeSnapshot() })
  page.waitForFunction = async () => { throw Error('PRIVATE_FIXTURE') }
  page.evaluate = async () => assert.fail('must not inspect or capture an unready page')
  const entry = { ...entryFor('signed-out-login'), pageKey: 'synthetic-timeout' }
  await assert.rejects(captureFrom({ page, entry }), { code: 'readiness-timeout' })
  const result = await vb.capturePage({ ctx: mockCtx({ page }), entry, baseUrl: STAGING, baseOrigin: STAGING,
    expectedEmail: TEST_EMAIL, outDir: testOutDir, screenshotKind: 'fullPage', note: () => {}, scope: 'baseline' })
  assert.deepEqual(result.reasons, ['capture-error:readiness-timeout'])
  assert.equal(result.screenshot, null)
  assert.equal(page.screenshotCalls.length, 0)
  assert.equal(fs.existsSync(path.join(testOutDir, 'baseline/synthetic-timeout-390-light.png')), false)
})
