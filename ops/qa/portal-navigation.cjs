'use strict'
// Read-only browser QA. Baseline records existing public routes before deployment;
// verify compares status, destination, visible main content and link destinations.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const mask = value => value.replace(/([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9.-]+\.[a-z]{2,})/gi, (_, local, domain) => local.slice(0, 2) + '***@' + domain)
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')
const routes = ['/courses/masa-banishima', '/courses/masa-banishima/consent', '/courses/masa-banishima/screening', '/courses/masa-banishima/screening/stop', '/courses/masa-banishima/welcome', '/login', '/courses/dmama-haya', '/learn']
const base = process.env.PORTAL_BASE_URL || 'http://127.0.0.1:8964'
assert.ok(['127.0.0.1', 'localhost', 'course-hub-private-preview.onrender.com'].includes(new URL(base).hostname))
const canonicalOrigin = process.env.SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL || 'https://gameofcreation.tech'
const baselineFile = process.env.PORTAL_BASELINE
const out = process.env.PORTAL_SHOTS
const baselineMode = process.argv.includes('--baseline')
;(async () => {
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = { routes: [], pages: [], seriousOrCritical: 0 }
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', serviceWorkers: 'block' })
    // Never submit forms, send analytics, or visit external product links.
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url())
      return ['GET', 'HEAD'].includes(req.method()) && url.origin === new URL(base).origin
        ? route.continue() : route.abort()
    })
    const page = await context.newPage()
    for (const route of process.env.PORTAL_NEW_ONLY === '1' ? [] : routes) {
      console.log('ROUTE ' + route)
      const response = await page.goto(base + route, { waitUntil: 'networkidle', timeout: 60000 })
      const main = page.locator('main')
      const content = await main.innerText()
      const links = await page.locator('main a[href]').evaluateAll(nodes => nodes.map(n => [n.textContent, n.getAttribute('href')]))
      results.routes.push({ route, status: response.status(), destination: new URL(page.url()).pathname, contentHash: hash(content), linksHash: hash(links), content: mask(content), links: JSON.parse(mask(JSON.stringify(links))) })
      assert.equal(response.status(), route === '/courses/dmama-haya' ? 404 : 200, route)
    }
    if (baselineMode) {
      fs.writeFileSync(baselineFile, JSON.stringify(results.routes, null, 2))
      console.log('BASELINE_RECORDED ' + routes.length)
      return
    }
    if (baselineFile) assert.deepEqual(results.routes, JSON.parse(fs.readFileSync(baselineFile, 'utf8')), 'existing route content changed')
    const doc = JSON.parse(fs.readFileSync(path.join(process.env.PORTAL_SOURCE || path.join(__dirname, '../..'), 'content/manual-ro-vortex.json'), 'utf8'))
    const textOf = text => text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    for (const width of [375, 390, 1280]) for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 900 })
      await context.addCookies([{ name: 'tdspace-theme', value: theme, url: base }])
      await page.addInitScript(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
      for (const [slug, title] of [['systems', 'מערכות'], ['systems/manual-ro-vortex', doc.markdown.split('\n')[0].slice(2)]]) {
        const response = await page.goto(base + '/' + slug, { waitUntil: 'networkidle', timeout: 60000 })
        assert.equal(response.status(), 200)
        if (slug === 'systems/manual-ro-vortex') {
          const canonical = page.locator('link[rel="canonical"]')
          assert.equal(await canonical.count(), 1, 'manual has exactly one canonical')
          assert.equal(await canonical.getAttribute('href'), new URL('/' + slug, canonicalOrigin).href)
        }
        assert.equal(await page.locator('h1').innerText(), title)
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
        assert.equal(await page.locator('html').getAttribute('data-' + theme), '')
        assert.equal(await page.locator('main nav a').count(), 4)
        assert.deepEqual(await page.locator('main nav a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href'))), ['/courses', '/courses/masa-banishima', '/water', '/systems'])
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow')
        if (slug.includes('manual-')) {
          const expected = doc.markdown.trim().split(/\n+/).map(line => textOf(line.replace(/^#{1,2} |^- |^\d+\. /g, '')))
          const actual = (await page.locator('article').innerText()).split(/\n+/).filter(Boolean)
          assert.deepEqual(actual, expected, 'manual source text must be verbatim')
          assert.deepEqual(await page.locator('article a').evaluateAll(nodes => nodes.map(n => n.getAttribute('href'))), [...doc.markdown.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(m => m[1]))
        }
        await page.addScriptTag({ path: process.env.AXE_PATH })
        const violations = await page.evaluate(async () => (await axe.run(document)).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => ({ id: v.id, impact: v.impact, targets: v.nodes.map(n => n.target) })))
        results.seriousOrCritical += violations.length
        assert.deepEqual(violations, [], 'axe serious/critical')
        if (out) {
          fs.mkdirSync(out, { recursive: true })
          await page.screenshot({ path: path.join(out, `${slug.replaceAll('/', '-') || 'home'}-${width}-${theme}.png`), fullPage: true })
        }
        results.pages.push({ path: '/' + slug, width, theme, status: 200, axe: violations })
      }
    }
    // Navigate the menu and the systems link with real clicks.
    await page.goto(base)
    await page.locator('.site-public-menu a[href="/water"]').click()
    await page.waitForURL(base + '/water')
    await page.locator('.site-public-menu a[href="/systems"]').click()
    await page.waitForURL(base + '/systems')
    await page.locator('main a[href="/systems/manual-ro-vortex"]').click()
    await page.waitForURL(base + '/systems/manual-ro-vortex')
    await page.locator('main nav a[href="/courses/masa-banishima"]').click()
    await page.waitForURL(base + '/courses/masa-banishima')
    if (process.env.PORTAL_RESULT) fs.writeFileSync(process.env.PORTAL_RESULT, JSON.stringify(results, null, 2))
    console.log(JSON.stringify({ existingRoutes: results.routes.length, pageChecks: results.pages.length, seriousOrCritical: results.seriousOrCritical, navigation: 'PASS' }))
  } finally { await browser.close() }
})().catch(error => { console.error(error.message); process.exitCode = 1 })
