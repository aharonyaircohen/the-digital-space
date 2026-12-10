'use strict'
// Isolated KOD-111 case. No playback and no saved-position writes.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const sanitizer = require('./log-sanitizer.cjs')
const { buildHydrationFixture, checkHydration } = require('./resume-thumbnail-hydration.cjs')
const { captureMaskedScreenshot } = require('./visual-baseline-masking.cjs')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')
const { expectedSavedPosition, checkSavedPosition } = require('./resume-saved-position.cjs')

function validateConfig(env) {
  assert.equal(env.TARGET, 'staging', 'resume-thumbnail requires TARGET=staging')
  const base = new URL(env.BASE_URL)
  assert.equal(base.origin, 'https://course-hub-private-preview.onrender.com', 'fixed staging origin required')
  assert.ok(path.isAbsolute(env.KOD_THUMB_FIXTURE_SOURCE || ''), 'explicit absolute KOD_THUMB_FIXTURE_SOURCE required')
  assert.ok(env.OUT_DIR, 'OUT_DIR required')
  assert.ok(['0', '1', undefined].includes(env.KOD_THUMB_OFFLINE), 'KOD_THUMB_OFFLINE must be 0 or 1')
  return { repo: fs.realpathSync(env.KOD_THUMB_FIXTURE_SOURCE), origin: base.origin, offline: env.KOD_THUMB_OFFLINE === '1' }
}

// Only the credential login is allowed to write. Exact origin and path; no progress exceptions.
function allowRequest(method, rawUrl, origin) {
  const url = new URL(rawUrl)
  return ['GET', 'HEAD'].includes(method) ||
    (method === 'POST' && url.origin === origin && url.pathname === '/api/users/login')
}

// Runs in the browser; return only artwork state, never learner text or raw DOM.
function liveThumbnailStates(nodes) {
  return nodes.map(label => {
    const container = label.closest('button') || label.parentElement
    const art = [...container.children].find(node => node.matches('img, span[aria-hidden="true"]'))
    if (!art) return { valid: false, state: 'missing' }
    const rect = art.getBoundingClientRect()
    const style = art.ownerDocument.defaultView.getComputedStyle(art)
    const dimensions = rect.width > 0 && rect.height > 0 && Math.abs(rect.height / rect.width - 9 / 16) < 0.03
    if (art.tagName === 'IMG') {
      const safeUrl = /^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/hqdefault\.jpg$/.test(art.getAttribute('src') || '')
      return { valid: dimensions && safeUrl && art.currentSrc === art.src && art.complete && art.naturalWidth > 0 && art.alt === '', state: 'image' }
    }
    return { valid: dimensions && style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.display !== 'none', state: 'fallback' }
  })
}

async function run(env = process.env) {
  const { repo, origin, offline } = validateConfig(env)
  const savedSeconds = expectedSavedPosition(env, offline)
  // Resolve build dependencies from the explicitly selected repository; Playwright stays installed in /srv/ops/qa.
  const repoRequire = createRequire(path.join(repo, 'package.json'))
  const { build } = repoRequire('esbuild')
  const { chromium } = require('playwright')
  const fixture = path.join(repo, 'tests/resume-thumbnail-fixture.tsx')
  const bundle = await build({ stdin: { contents: `import {mount} from ${JSON.stringify(fixture)}; window.thumbnailFixture=mount(document.querySelector('main'));`,
    resolveDir: repo, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { 'next/navigation': path.join(repo, 'tests/next-navigation-mock.mjs') },
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' })
  const hydrationFixture = await buildHydrationFixture(repo, build)
  const tokens = fs.readFileSync(path.join(repo, 'app/tokens.css'), 'utf8')
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = []
  const blocked = []
  const pageErrors = []
  fs.mkdirSync(env.OUT_DIR, { recursive: true })
  try {
    for (const width of [390, 1280]) for (const mode of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: mode, reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        await context.addCookies([{ name: 'tdspace-theme', value: mode, url: origin }])
        await context.addInitScript(choice => {
          try { localStorage.setItem('tdspace-preview-theme', choice) } catch {}
        }, mode)
        await context.route('**/*', route => {
          const req = route.request()
          if (!allowRequest(req.method(), req.url(), origin)) {
            blocked.push({ method: req.method(), path: new URL(req.url()).pathname })
            return route.abort()
          }
          // Offline must never contact staging, third parties or any other host.
          if (offline) return route.abort()
          return route.continue()
        })
        const page = await context.newPage()
        page.on('pageerror', () => pageErrors.push(`${width}-${mode}: page error`))
        if (!offline) {
          assert.ok(env.TEST_USER_EMAIL && env.TEST_USER_PASSWORD, 'staging login credentials required')
          // Browser fetch traverses the same context route guard as all subsequent traffic.
          await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' })
          const login = await page.evaluate(async ({ email, password }) => {
            const response = await fetch('/api/users/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
            const json = await response.json()
            return { status: response.status, id: json.user?.id, role: json.user?.role }
          }, { email: env.TEST_USER_EMAIL, password: env.TEST_USER_PASSWORD })
          assert.equal(login.status, 200)
          assert.equal(login.id, 6, 'only QA learner 6 may be used')
          assert.equal(login.role, 'learner')
          for (const pathname of ['/learn', '/learn/3']) {
            const response = await page.goto(origin + pathname, { waitUntil: 'networkidle' })
            assert.equal(response.status(), 200)
            const labels = page.getByText(/^להמשיך:/)
            const count = await labels.count()
            if (savedSeconds !== null) assert.equal(count, 1, 'saved-position fixture card is absent')
            // Poll through pending lazy loads or hydration fallback without activating progress.
            let thumbnails = []
            if (count) {
              for (let attempt = 0; attempt < 50; attempt++) {
                thumbnails = await labels.evaluateAll(liveThumbnailStates)
                if (thumbnails.every(art => art.valid)) break
                await page.waitForTimeout(100)
              }
              assert.ok(thumbnails.length === count && thumbnails.every(art => art.valid), 'live resume artwork must be a loaded safe thumbnail or decorative fallback')
            }
            const shot = `live-${width}-${mode}-${pathname === '/learn' ? 'library' : 'course'}.png`
            const capture = await captureMaskedScreenshot(page, { fullPage: true, sensitiveValues: [env.TEST_USER_EMAIL] })
            fs.writeFileSync(path.join(env.OUT_DIR, shot), capture.bytes)
            const savedPosition = savedSeconds === null ? null : await checkSavedPosition({
              page, pathname, seconds: savedSeconds, width, mode, outDir: env.OUT_DIR, email: env.TEST_USER_EMAIL,
            })
            results.push({ evidence: 'live-read-only', width, mode, pathname, resumeCount: count, thumbnails, shot, masking: capture.masking,
              ...(savedPosition ? { savedPosition } : {}),
              status: savedPosition ? 'existing saved-position card and landing verified; writes blocked'
                : count ? 'present; artwork verified; no activation' : 'absent; synthetic coverage follows' })
          }
        } else {
          results.push({ evidence: 'live-not-run', width, mode, status: 'offline-only; no staging access' })
        }
        results.push(...await checkHydration({ context, fixture: hydrationFixture, tokens, width, mode, outDir: env.OUT_DIR }))
        // Separate page and origin: no live DOM or saved state is altered for synthetic evidence.
        const synthetic = await context.newPage()
        synthetic.on('pageerror', () => pageErrors.push(`${width}-${mode}: fixture page error`))
        await synthetic.setContent(`<html lang="he" dir="rtl" data-${mode}><head></head><body><h1>KOD-111 — SYNTHETIC / סינתטי</h1><main></main></body></html>`)
        await synthetic.addStyleTag({ content: tokens + '\nh1{font-size:20px;overflow-wrap:anywhere;margin:12px}' })
        await synthetic.addScriptTag({ content: bundle.outputFiles[0].text })
        // Deterministic image decoding, HTTP 404 and network failure. No image-host dependency.
        let imageState = 'success'
        await synthetic.route('https://i.ytimg.com/**', route => {
          if (imageState === 'network') return route.abort('failed')
          if (imageState === '404') return route.fulfill({ status: 404, body: '' })
          return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=', 'base64') })
        })
        const render = id => synthetic.evaluate(videoId => window.thumbnailFixture.render(videoId), id)
        const sample = async (state, images) => {
          await synthetic.waitForFunction(count => document.querySelectorAll('main img').length === count, images)
          if (images) await synthetic.waitForFunction(() => [...document.querySelectorAll('main img')].every(img => img.complete && img.naturalWidth > 0))
          assert.ok(await synthetic.evaluate(choice => document.documentElement.hasAttribute(`data-${choice}`), mode), 'requested theme is applied')
          const attributes = await synthetic.locator('[data-variant]').evaluateAll(nodes => nodes.map(node => {
            const art = node.querySelector('img, span[aria-hidden=true]')
            const bounds = art?.getBoundingClientRect()
            return { variant: node.getAttribute('data-variant'), image: !!node.querySelector('img'),
              width: bounds?.width, height: bounds?.height, background: art && getComputedStyle(art).backgroundColor,
              decorative: art?.getAttribute('alt') === '' || art?.getAttribute('aria-hidden') === 'true' }
          }))
          assert.equal(attributes.length, 3)
          for (const art of attributes) {
            if (state !== 'invalid') {
              assert.ok(art.width > 0 && art.height > 0 && art.decorative, 'stable decorative artwork')
              const expected = art.variant === 'row' ? 80 : (art.variant === 'card' ? 160 : 72) * (width < 600 ? 0.7 : 1)
              assert.ok(Math.abs(art.width - expected) < 1, 'original responsive width preserved')
              assert.ok(Math.abs(art.height / art.width - 9 / 16) < 0.03, '16:9 preserved')
              assert.notEqual(art.background, 'rgba(0, 0, 0, 0)', 'token-colored surface')
            }
          }
          if (state !== 'invalid') {
            const liveCheck = await synthetic.getByText(/^להמשיך:/).evaluateAll(liveThumbnailStates)
            assert.equal(liveCheck.length, 2)
            assert.ok(liveCheck.every(art => art.valid), 'live artwork validator accepts actual successful images and fallback')
          }
          assert.ok(await synthetic.getByRole('button', { name: /להמשיך:/ }).isEnabled())
          const shot = `synthetic-${width}-${mode}-${state}.png`
          await synthetic.screenshot({ path: path.join(env.OUT_DIR, shot), fullPage: true })
          results.push({ evidence: 'synthetic-actual-components', width, mode, state, attributes, shot })
        }
        await render('M7lc1UVf-VE')
        await sample('success', 3)
        imageState = '404'
        await render('dQw4w9WgXcQ')
        await sample('404', 0)
        imageState = 'network'
        await render('sample00001')
        await sample('network', 0)
        imageState = 'success'
        await render('M7lc1UVf-VE')
        await sample('recovery', 3)
        await render('../invalid')
        await sample('invalid', 0)
      } finally { await context.close() }
    }
    // Hydrating live course pages may attempt a view POST; the guard aborts and records it.
    // Synthetic fixtures never attempt writes. Login is the only permitted POST.
    assert.deepEqual(pageErrors, [], 'no React runtime errors')
    sanitizer.writeJsonFile(path.join(env.OUT_DIR, 'resume-thumbnail.json'), { passed: true, offline, results, blocked, pageErrors })
  } catch (error) {
    sanitizer.writeJsonFile(path.join(env.OUT_DIR, 'resume-thumbnail.json'), { passed: false, offline, results, blocked, pageErrors, error: String(error.stack) })
    throw error
  } finally { await browser.close() }
}

module.exports = { run, validateConfig, allowRequest, liveThumbnailStates }
