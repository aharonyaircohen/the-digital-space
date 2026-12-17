'use strict'
// Full-page brand regression gate. No production origins or application writes.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {matrix} = require('./visual-pages.cjs')
const {STAGING_ORIGIN, decodePngRgba, canonicalizePathname} = require('./visual-baseline.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const {safeConsole} = require('./log-sanitizer.cjs')

function originFor(mode, value) {
  const url = new URL(value)
  if (url.href !== url.origin + '/' || url.username || url.password) throw new Error('origin-required')
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const preview = url.protocol === 'https:' && /^course-hub-private-preview-pr-[0-9]+(?:-[a-z0-9]+)?\.onrender\.com$/.test(url.hostname)
  if (mode === 'record' ? url.origin !== STAGING_ORIGIN : (!local && !preview) || url.origin === STAGING_ORIGIN) throw new Error('unsafe-visual-origin')
  return url.origin
}

function allowedBrowserRequest({method, url, navigation, resourceType}, origin) {
  const parsed = new URL(url)
  const pathname = canonicalizePathname(parsed.pathname)
  if (!['GET', 'HEAD'].includes(method) || pathname === null || /(?:^|\/)(?:17530|17532)(?:\/|$)/.test(pathname)) return false
  if (parsed.origin === origin) return true
  return !navigation && ['image', 'font'].includes(resourceType) && parsed.protocol === 'https:'
}

// Exact pixels: neither a channel tolerance nor a percentage budget can hide
// an unexplained design change. Captures use the same pinned browser per run.
function comparePng(reference, actual) {
  const a = decodePngRgba(reference), b = decodePngRgba(actual)
  if (!a.ok || !b.ok || !a.nonBlank || !b.nonBlank) return {ok: false, reason: 'invalid-or-blank-png'}
  if (a.width !== b.width || a.height !== b.height) return {ok: false, reason: 'dimensions', changedPixels: null}
  let changedPixels = 0
  for (let i = 0; i < a.rgba.length; i += 4) {
    if ([0, 1, 2, 3].some(c => a.rgba[i+c] !== b.rgba[i+c])) changedPixels++
  }
  return {ok: changedPixels === 0, changedPixels, totalPixels: a.width * a.height}
}

// Runs in the browser. Diagnostic selectors omit text, names and input values.
function inspectUsability() {
  const visible = el => {
    if (!el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) return false
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && r.right > 0 && r.left < document.documentElement.clientWidth && r.bottom + scrollY > 0 && r.top + scrollY < document.documentElement.scrollHeight
  }
  const selector = el => el.tagName.toLowerCase() + (typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '')
  const tinyText = [], tapTargets = []
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el)) continue
    if ([...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim()) && parseFloat(getComputedStyle(el).fontSize) < 12) {
      tinyText.push({selector: selector(el), size: parseFloat(getComputedStyle(el).fontSize)})
    }
  }
  for (const el of document.querySelectorAll('a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="switch"],[tabindex="0"]')) {
    if (!visible(el) || el.disabled || el.closest('[inert]')) continue
    // The associated label is part of a native checkbox/radio's actual hit area.
    const boxes = [el, ...((el.matches('input[type="checkbox"],input[type="radio"]') && el.labels) || [])].filter(visible).map(e => e.getBoundingClientRect())
    if (!boxes.some(r => r.width >= 44 && r.height >= 44)) {
      const r = el.getBoundingClientRect()
      tapTargets.push({selector: selector(el), width: r.width, height: r.height})
    }
  }
  return {tinyText, tapTargets, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    theme: document.documentElement.hasAttribute('data-light') ? 'light' : document.documentElement.hasAttribute('data-dark') ? 'dark' : 'unknown'}
}

const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
function validateManifest(manifest, directory) {
  const cells = matrix()
  if (manifest.schema !== 1 || manifest.origin !== STAGING_ORIGIN || !/^[a-f0-9]{40}$/.test(manifest.sha || '') || manifest.cells?.length !== cells.length) throw new Error('baseline-manifest-invalid')
  for (const cell of cells) {
    const recorded = manifest.cells.find(c => c.file === cell.file)
    if (!recorded || recorded.key !== cell.key || recorded.width !== cell.width || recorded.theme !== cell.theme || recorded.route !== cell.route || recorded.auth !== cell.auth || digest(fs.readFileSync(path.join(directory, cell.file))) !== recorded.sha256) throw new Error('baseline-cell-missing-or-tampered')
  }
}

async function run({mode, origin, expectedSha, output, baseline, email, password, browserOptions, keys, widths}) {
  if (!['record', 'compare'].includes(mode)) throw new Error('mode-required')
  origin = originFor(mode, origin)
  if (!/^[a-f0-9]{40}$/.test(expectedSha || '')) throw new Error('expected-build-sha-required')
  if (!email || !password) throw new Error('dedicated-learner-credentials-required')
  if (mode === 'compare' && (keys || widths)) throw new Error('partial-comparison-forbidden')
  let reference
  if (mode === 'compare') {
    reference = JSON.parse(fs.readFileSync(path.join(baseline, 'manifest.json'), 'utf8'))
    validateManifest(reference, baseline)
  }
  fs.mkdirSync(output, {recursive: true})
  const browser = await require('playwright').chromium.launch(browserOptions || require('./browser-launch.cjs').chromiumLaunchOptions())
  const result = {schema: 1, origin, sha: expectedSha, capturedAt: new Date().toISOString(), cells: []}
  try {
    // Attest the deployment before sending credentials, not after login.
    const loginContext = await browser.newContext()
    let learnerCookies
    try {
      const health = await loginContext.request.get(origin + '/healthz', {maxRedirects: 0})
      if (health.status() !== 200 || health.headers()['x-build-sha'] !== expectedSha) throw new Error('build-sha-mismatch')
      const response = await loginContext.request.post(origin + '/admin/api/users/login', {headers: {Origin: origin}, data: {email, password}, timeout: 60000, maxRedirects: 0})
      const data = await response.json()
      if (response.status() !== 200 || String(data.user?.id) !== '3' || typeof data.token !== 'string') throw new Error('dedicated-learner-login-failed')
      learnerCookies = [{name: 'payload-token', value: data.token, url: origin, httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'Lax'}]
    } finally {await loginContext.close()}
    // Serial contexts keep memory bounded and isolate every route/theme/width.
    for (const cell of matrix().filter(c => (!keys || keys.includes(c.key)) && (!widths || widths.includes(c.width)))) {
      const context = await browser.newContext({viewport: {width: cell.width, height: cell.height}, locale: 'he-IL', colorScheme: cell.theme, reducedMotion: 'reduce', deviceScaleFactor: 1, serviceWorkers: 'block'})
      try {
        await context.addCookies([{name: 'tdspace-theme', value: cell.theme, url: origin}])
        await context.addInitScript(theme => localStorage.setItem('tdspace-preview-theme', theme), cell.theme)
        // Only the explicit, attested QA login above can POST. Cross-origin
        // navigations and protected course requests are refused before dispatch.
        await context.route('**/*', route => {
          const request = route.request()
          return allowedBrowserRequest({method: request.method(), url: request.url(), navigation: request.isNavigationRequest(), resourceType: request.resourceType()}, origin) ? route.continue() : route.abort()
        })
        if (cell.auth) await context.addCookies(learnerCookies)
        const page = await context.newPage()
        const response = await page.goto(origin + cell.route, {waitUntil: 'networkidle', timeout: 60000})
        if (!response || response.headers()['x-build-sha'] !== expectedSha) throw new Error('build-sha-mismatch')
        const final = new URL(page.url())
        if (final.origin !== origin || !(cell.expectedPaths || [cell.route]).includes(final.pathname) || !(cell.expectedStatuses || [cell.key === 'notfound' ? 404 : 200]).includes(response.status())) throw new Error('unexpected-page-or-status')
        await page.evaluate(() => document.fonts.ready)
        // Lazy images and motion reach their resting state before the capture.
        await page.evaluate(async () => {
          for (let y = 0; y < document.documentElement.scrollHeight; y += 700) {scrollTo(0, y); await new Promise(resolve => setTimeout(resolve, 40))}
          scrollTo(0, 0)
          await Promise.all([...document.images].map(image => image.decode().catch(() => {})))
        })
        const usability = await page.evaluate(inspectUsability)
        if (usability.theme !== cell.theme) throw new Error('theme-not-applied')
        const shot = await captureMaskedScreenshot(page, {fullPage: true, sensitiveValues: [email], accountNameRequired: cell.key === 'account', anonymizeAvatars: true})
        const png = decodePngRgba(shot.bytes)
        if (!png.ok || !png.nonBlank || png.width !== cell.width) throw new Error('invalid-capture')
        fs.writeFileSync(path.join(output, cell.file), shot.bytes, {flag: 'wx'})
        const comparison = mode === 'compare' ? comparePng(fs.readFileSync(path.join(baseline, cell.file)), shot.bytes) : null
        result.cells.push({...cell, finalPath: final.pathname, status: response.status(), sha256: digest(shot.bytes), usability, comparison,
          ok: mode === 'record' || (reference.cells.find(c => c.file === cell.file).finalPath === final.pathname && reference.cells.find(c => c.file === cell.file).status === response.status() && comparison.ok && !usability.overflow && !usability.tinyText.length && !usability.tapTargets.length)})
        safeConsole.log(`${mode} ${cell.file}: ${result.cells.at(-1).ok ? 'PASS' : 'FAIL'}`)
      } finally {await context.close()}
      // Preserve successful evidence even if a later page fails closed.
      fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(result, null, 2))
    }
    if (!keys && !widths && result.cells.length !== matrix().length) throw new Error('incomplete-matrix')
    // Detect a staging deployment that changed while the reference was captured.
    const check = await browser.newContext()
    try {
      const health = await check.request.get(origin + '/healthz', {maxRedirects: 0})
      if (health.status() !== 200 || health.headers()['x-build-sha'] !== expectedSha) throw new Error('build-changed-during-capture')
    } finally {await check.close()}
    return result
  } finally {await browser.close()}
}

module.exports = {allowedBrowserRequest, originFor, comparePng, inspectUsability, validateManifest, run}
if (require.main === module) {
  run({mode: process.env.VISUAL_MODE, origin: process.env.VISUAL_ORIGIN, expectedSha: process.env.VISUAL_EXPECTED_SHA,
    output: process.env.VISUAL_OUTPUT_DIR, baseline: process.env.VISUAL_BASELINE_DIR,
    email: process.env.VISUAL_LEARNER_EMAIL, password: process.env.VISUAL_LEARNER_PASSWORD})
    .then(result => {if (result.cells.some(c => !c.ok)) process.exitCode = 1})
    .catch(() => {safeConsole.error('FAIL visual gate: configuration, navigation, identity, capture or baseline validation failed'); process.exitCode = 1})
}
