import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import test from 'node:test'

const require = createRequire(import.meta.url)
const vb = require('../ops/qa/visual-baseline.cjs')
const q2b = require('../ops/qa/q2-focus-rings.cjs')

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

// ---------------------------------------------------------------------------
// Offline runtime probes. Everything below uses in-memory mocks or a vm-run
// in-page probe: no browser, no network, no filesystem reads or writes.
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

function captureFrom({ page, entry, bytes = pngBytes(), response = { status: () => 200 }, extraEntry = {} }) {
  return vb.buildCapture({
    page, response, entry: { ...entry, ...extraEntry },
    expectedEmail: TEST_EMAIL, outDir: 'unused', screenshotKind: 'fullPage',
    consoleErrorCount: () => 0, q2b, screenshotBytes: bytes,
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
    'unused', 'fullPage', () => {}, 'vb:test', pngBytes(),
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
    baseUrl: STAGING, baseOrigin: STAGING, expectedEmail: TEST_EMAIL, outDir: 'unused',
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

test('readStagingCommitSha disables redirects and never follows an off-origin health redirect', async () => {
  const saved = process.env.STAGING_COMMIT_SHA
  delete process.env.STAGING_COMMIT_SHA
  try {
    const options = []
    const offOrigin = mockCtx({
      getHandler: async (url, opts) => {
        options.push(opts)
        return { status: () => 302, ok: () => false, headers: () => ({ location: 'https://gameofcreation.tech/api/health' }) }
      },
    })
    const refused = await vb.readStagingCommitSha(offOrigin, STAGING, STAGING)
    assert.deepEqual(refused, { sha: null, source: 'unavailable' })
    assert.equal(options.length, 1)
    assert.equal(options[0].maxRedirects, 0)

    const healthy = mockCtx({
      getHandler: async () => ({ status: () => 200, ok: () => true, headers: () => ({}), json: async () => ({ commitSha: 'abc1234' }) }),
    })
    assert.deepEqual(await vb.readStagingCommitSha(healthy, STAGING, STAGING), { sha: 'abc1234', source: 'health' })
  } finally {
    if (saved === undefined) delete process.env.STAGING_COMMIT_SHA
    else process.env.STAGING_COMMIT_SHA = saved
  }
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

test('baseline guard aborts off-origin requests and unchecked redirects and validates the login POST Location', async () => {
  let handler = null
  const install = (ctx) => vb.installBaselineGuard(ctx, 'vb:test', STAGING, () => {})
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
  const okResponse = () => ({ status: () => 200, headers: () => ({}), body: async () => Buffer.alloc(0) })

  await install({ route: async (pattern, fn) => { handler = fn }, request: { get: async () => okResponse() } })
  let route = makeRoute('https://gameofcreation.tech/x', 'GET', okResponse())
  await handler(route)
  assert.deepEqual(route.actions.map((action) => action.kind), ['abort'])

  route = makeRoute(STAGING + '/x', 'GET', { status: () => 302, headers: () => ({ location: 'https://gameofcreation.tech/x' }), body: async () => Buffer.alloc(0) })
  await handler(route)
  assert.ok(route.actions.some((action) => action.kind === 'abort'))
  assert.ok(route.actions.some((action) => action.kind === 'fetch' && action.opts.maxRedirects === 0))

  await install({
    route: async (pattern, fn) => { handler = fn },
    request: { get: async (url, options) => { assert.equal(options.maxRedirects, 0); return { status: () => 200, ok: () => true, headers: () => ({}) } } },
  })
  route = makeRoute(STAGING + '/x', 'GET', { status: () => 302, headers: () => ({ location: '/y' }), body: async () => Buffer.from('ok') })
  await handler(route)
  const fulfilled = route.actions.find((action) => action.kind === 'fulfill')
  assert.ok(fulfilled)
  assert.equal(fulfilled.value.headers.location, STAGING + '/y')

  let gets = 0
  await install({
    route: async (pattern, fn) => { handler = fn },
    request: { get: async () => { gets++; return { status: () => 200, headers: () => ({}) } } },
  })
  route = makeRoute(STAGING + '/auth/test-login', 'POST', { status: () => 302, headers: () => ({ location: '/learn' }), body: async () => Buffer.alloc(0) })
  await handler(route)
  assert.equal(gets, 0)
  assert.ok(route.actions.some((action) => action.kind === 'fulfill'))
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
    getBoundingClientRect: () => ({ width: extra.width == null ? 10 : extra.width, height: 10 }),
    querySelectorAll: () => [],
    querySelector: () => null,
    matches: () => false,
  }
}

/** Run the real in-page probe in a vm against a minimal fake DOM. */
function vmSnapshot({ guideName = '', accountName = null, adminDenied = false, loginForm = false, scrollWidth = 390, clientWidth = 390 } = {}) {
  const root = fakeElement('html', '', { attrs: new Set(['data-light']) })
  root.style = { colorScheme: 'light' }
  root.scrollHeight = 100
  root.scrollWidth = scrollWidth
  root.clientWidth = clientWidth
  const body = fakeElement('body', '')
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
      return []
    },
    querySelector: () => login,
  }
  const sandbox = {
    document,
    window: {
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)', borderTopColor: 'rgb(0, 0, 0)' }),
      localStorage: { getItem: () => 'light' },
      location: { href: STAGING + '/courses/masa-banishima' },
    },
  }
  const fn = vm.runInNewContext(`(${vb.snapshotInPage.toString()})`, sandbox)
  return fn({
    expectedEmail: TEST_EMAIL,
    cookieName: vb.COOKIE_NAME,
    storageKey: vb.STORAGE_KEY,
    demoNames: Array.from(vb.DEMO_DISPLAY_NAMES),
    nameMarkers: [...vb.PUBLIC_NAME_MARKERS],
  })
}

test('public-name preflight refuses screenshots with a generic reason and no name text', async () => {
  const named = vmSnapshot({ guideName: 'REAL_PERSON_XYZ' })
  assert.equal(named.pii.publicNameRendered, true)
  assert.ok(!JSON.stringify(named).includes('REAL_PERSON_XYZ'))
  assert.equal(vmSnapshot({}).pii.publicNameRendered, false)

  const screenshotCalls = []
  const page = mockPage({ snapshot: named, screenshotCalls })
  page.screenshot = async () => { throw new Error('screenshot must be refused') }
  const capture = await vb.buildCapture({
    page, response: { status: () => 200 }, entry: entryFor('signed-out-landing'),
    expectedEmail: TEST_EMAIL, outDir: 'unused', screenshotKind: 'fullPage',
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

test('only the exact synthetic Demo learner name is accepted and overflow has zero tolerance', async () => {
  const demo = vmSnapshot({ accountName: 'Demo learner' })
  assert.equal(demo.identity.nameDisplayed, true)
  assert.equal(demo.identity.matches, true)
  assert.equal(vmSnapshot({ accountName: 'Someone Else' }).identity.matches, false)
  assert.equal(vmSnapshot({ accountName: 'demo-viewer' }).identity.matches, false)

  const accepted = await captureFrom({
    page: mockPage({ snapshot: makeSnapshot({ finalUrl: STAGING + '/account', identity: { nameDisplayed: true, matches: true } }) }),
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

test('capture errors keep typed causes without raw messages and unavailable pages keep failing gaps', async () => {
  assert.equal(vb.safeCaptureErrorReason(Object.assign(new Error('x'), { name: 'ReferenceError' })), 'capture-error:reference')
  assert.equal(vb.safeCaptureErrorReason(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'capture-error:timeout')
  assert.equal(vb.safeCaptureErrorReason({ code: 'navigation-refused' }), 'capture-error:navigation-refused')
  assert.equal(vb.safeCaptureErrorReason(new Error('boom')), 'capture-error:generic')

  const page = mockPage({ snapshot: makeSnapshot() })
  page.goto = async () => { const err = new Error('raw secret detail'); err.name = 'ReferenceError'; throw err }
  const failed = await vb.capturePage({
    ctx: mockCtx({ page }), entry: entryFor('signed-out-login'),
    baseUrl: STAGING, baseOrigin: STAGING, expectedEmail: TEST_EMAIL, outDir: 'unused',
    screenshotKind: 'fullPage', note: () => {}, scope: 'vb:test', screenshotBytes: pngBytes(),
  })
  assert.ok(failed.reasons.some((reason) => reason.includes('capture-error:reference')))
  assert.ok(!JSON.stringify(failed).includes('raw secret detail'))

  const unavailable = await captureFrom({
    page: mockPage({ snapshot: makeSnapshot({ finalUrl: STAGING + '/courses/dmama-haya' }) }),
    entry: entryFor('signed-out-course-preview'),
    response: { status: () => 404 },
  })
  vb.finalizeCaptures([unavailable])
  assert.ok(unavailable.reasons.includes('unavailable-page'))
  assert.match(unavailable.gap, /^unavailable-page:/)
  assert.equal(unavailable.ok, false)
})

test('admin coverage starts at /admin and only the admin-dashboard gap is a passing N/A', () => {
  const admin = vb.PAGE_SPECS.find((spec) => spec.pageKey === 'signed-in-admin-access')
  assert.equal(admin.routeTemplate, '/admin')
  assert.equal(admin.expectedPaths[0], '/admin')
  assert.ok(admin.expectedPaths.includes('/admin/login'))
  assert.equal(vb.ADMIN_GAP.pageKey, 'admin-dashboard')
  assert.equal(vb.ADMIN_GAP.na, true)
  assert.equal(vb.ADMIN_GAP.fails, false)
  const manifest = vb.buildManifest()
  assert.equal(manifest.gaps.filter((gap) => gap.na === true && gap.fails === false).length, 1)
})
