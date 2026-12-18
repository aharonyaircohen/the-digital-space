'use strict'

// Read-only browser acceptance after disposable lifecycle fixtures are provisioned.
// Pixel review belongs to Kody/Chief; this runner records real staging PNGs.
// Usage: CMS_QA_MANIFEST=/private/fixtures.json CMS_QA_OUT=/private/shots node ops/qa/cms-phase1-staging.cjs
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')

const STAGING = 'https://course-hub-private-preview.onrender.com'
function safePath(url) {
  let pathname = url.pathname
  for (let i = 0; i < 4; i++) {
    const decoded = decodeURIComponent(pathname)
    if (decoded === pathname) break
    pathname = decoded
  }
  return !/\/(?:learn|courses)\/(?:1|2|3|17530|17532)(?:\/|$)/.test(pathname) &&
    !/\/(?:users|user)\/4(?:\/|$)/.test(pathname)
}
async function guardedRoute(route, origin) {
  try {
    const request = route.request(), url = new URL(request.url())
    if (url.origin !== origin || !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || !safePath(url)) return await route.abort()
    // Never let Chromium follow a redirect outside this interception boundary.
    const response = await route.fetch({maxRedirects: 0, timeout: 30000})
    if (response.status() >= 300 && response.status() < 400) return await route.abort()
    return await route.fulfill({response})
  } catch {await route.abort().catch(() => {})}
}
function validateManifest(manifest) {
  const base = new URL(manifest.origin)
  assert(base.origin === STAGING || (base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname)))
  assert(base.pathname === '/' && !base.search && !base.hash && !base.username && !base.password)
  assert(Array.isArray(manifest.cases) && manifest.cases.length > 0 && manifest.cases.length <= 20)
  const allowedRoles = ['public', 'admin', 'enrolled', 'preview', 'disabled']
  assert.equal(new Set(manifest.cases.map(cell => cell.key)).size, manifest.cases.length)
  for (const cell of manifest.cases) {
    assert(/^[a-z0-9-]{1,60}$/.test(cell.key))
    assert(allowedRoles.includes(cell.role))
    assert(typeof cell.path === 'string' && cell.path.startsWith('/') && !cell.path.startsWith('//'))
    const url = new URL(cell.path, base)
    assert(url.origin === base.origin && !url.username && !url.password)
    assert(safePath(url))
    assert([200, 401, 403, 404].includes(cell.status))
    assert(cell.role === 'public' || (typeof manifest.sessions?.[cell.role] === 'string' && Number.isSafeInteger(manifest.fixtureUserIds?.[cell.role]) && manifest.fixtureUserIds[cell.role] > 4))
  }
  return base.origin
}

async function run(manifest, outDir) {
  const origin = validateManifest(manifest)
  const {chromium} = require('playwright')
  await fs.mkdir(outDir, {recursive: true, mode: 0o700})
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = []
  const deadline = Date.now() + 10 * 60 * 1000
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) for (const cell of manifest.cases) {
      assert(Date.now() < deadline, 'QA time budget exhausted')
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 900}, colorScheme: theme,
        serviceWorkers: 'block', ...(cell.role === 'public' ? {} : {storageState: manifest.sessions[cell.role]})})
      try {
        let sensitiveValues = []
        await context.addCookies([{name: 'payload-theme', value: theme, url: origin}])
        await context.addInitScript(mode => {
          localStorage.setItem('tdspace-preview-theme', mode)
          document.cookie = `tdspace-preview-theme=${mode}; path=/; SameSite=Lax`
        }, theme)
        await context.routeWebSocket('**/*', socket => socket.close())
        await context.route('**/*', route => guardedRoute(route, origin))
        if (cell.role !== 'public') {
          const identity = await context.request.get(origin + '/admin/api/users/me', {maxRedirects: 0, timeout: 15000})
          assert.equal(identity.status(), 200)
          const {user} = await identity.json()
          sensitiveValues = [user?.email, user?.name].filter(value => typeof value === 'string' && value.trim())
          assert.equal(user?.id, manifest.fixtureUserIds[cell.role])
          assert.equal(user?.testUser, true)
          assert.equal(Boolean(user?.disabled), cell.role === 'disabled')
          assert.equal(user?.role, cell.role === 'admin' ? 'admin' : 'learner')
        }
        const page = await context.newPage()
        const response = await page.goto(origin + cell.path, {waitUntil: 'networkidle', timeout: 45000})
        assert.equal(response?.status(), cell.status)
        await page.evaluate(() => document.fonts.ready)
        if (cell.status === 200) {
          assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
          assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-dark') ? 'dark' : document.documentElement.hasAttribute('data-light') ? 'light' : document.documentElement.getAttribute('data-theme') || 'unset'), theme)
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
          if (cell.selector) assert(await page.locator(cell.selector).isVisible())
          if (cell.absentSelector) assert.equal(await page.locator(cell.absentSelector).count(), 0)
        }
        const screenshot = await captureMaskedScreenshot(page, {anonymizeAvatars: true, sensitiveValues})
        await fs.writeFile(path.join(outDir, `${cell.key}-${width}-${theme}.png`), screenshot.bytes, {mode: 0o600})
        const buildSha = response.headers()['x-build-sha'] || await page.locator('meta[name="build-sha"]').getAttribute('content').catch(() => null)
        results.push({buildSha: /^[a-f0-9]{7,40}$/.test(buildSha || '') ? buildSha : null, resolvedTheme: theme, key: cell.key, role: cell.role, width, theme, status: response.status(), masking: screenshot.masking})
      } finally {await context.close()}
      await new Promise(resolve => setTimeout(resolve, 3000))
    }
  } finally {await browser.close()}
  await fs.writeFile(path.join(outDir, 'cms-phase1.json'), JSON.stringify({results, pixelReview: 'Kody/Chief pending'}, null, 2), {mode: 0o600})
  return results.length
}
if (require.main === module) {
  Promise.resolve().then(async () => {
    assert(process.env.CMS_QA_MANIFEST && process.env.CMS_QA_OUT)
    const manifest = JSON.parse(await fs.readFile(process.env.CMS_QA_MANIFEST, 'utf8'))
    const count = await run(manifest, path.resolve(process.env.CMS_QA_OUT))
    console.log(`CMS Phase 1 browser cells passed: ${count}; pixel review pending`)
  }).catch(() => {console.error('CMS Phase 1 browser acceptance failed'); process.exitCode = 1})
}
module.exports = {validateManifest, guardedRoute}
