import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const vb = require('../ops/qa/visual-baseline.cjs')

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
    assert.ok(entry.auth === 'signed-in' || entry.auth === 'signed-out')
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
    'signed-out-course-preview', 'signed-out-learn-preview', 'signed-out-screening',
    'signed-in-learn', 'signed-in-video-course', 'signed-in-video-lesson', 'signed-in-account',
    'signed-in-purchase-thanks', 'signed-in-admin-access', 'signed-in-preview-overview',
  ]) assert.ok(keys.has(key), `missing page ${key}`)
})

test('redactRouteIds removes numeric and UUID ids, lesson values, other queries and hashes', () => {
  assert.equal(vb.redactRouteIds('/learn/123?lesson=456#survey-comparison'), '/learn/{id}?lesson={id}')
  assert.equal(
    vb.redactRouteIds('https://course-hub-private-preview.onrender.com/learn/550e8400-e29b-41d4-a716-446655440000?lesson=99&next=foo#z'),
    '/learn/{id}?lesson={id}',
  )
  assert.equal(vb.redactRouteIds('/learn/17530/17532'), '/learn/{id}/{id}')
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

test('buildManifest has the required schema, a single non-failing N/A and no input mutation', () => {
  const captures = [{ pageKey: 'x', reasons: [], nested: { a: 1 } }]
  const gaps = [{ pageKey: 'x', fails: true, reason: 'unavailable-page' }]
  deepFreeze(captures)
  deepFreeze(gaps)
  const manifest = vb.buildManifest({
    timestamp: '2026-12-08T00:00:00.000Z',
    stagingCommitSha: 'abc1234',
    commitShaSource: 'env',
    screenshotKind: 'viewport',
    captures,
    gaps,
  })
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.timestamp, '2026-12-08T00:00:00.000Z')
  assert.equal(manifest.stagingCommitSha, 'abc1234')
  assert.equal(manifest.commitShaSource, 'env')
  assert.equal(manifest.screenshotKind, 'viewport')
  assert.equal(manifest.pages.length, vb.PAGE_SPECS.length * 4)
  assert.equal(manifest.gaps.filter((gap) => gap.na === true).length, 1)
  assert.deepEqual(manifest.gaps[0], vb.ADMIN_GAP)
  assert.match(manifest.gaps[0].reason, /admin test account/)
  assert.equal(manifest.gaps[0].fails, false)
  assert.equal(manifest.gaps[1].fails, true)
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
