'use strict'
// Read-only systems acceptance: never submit forms or follow external links.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {headerFailures} = require('./site-shell.cjs')
const {allowRequest, imageFailures} = require('./site-home-policy.cjs')
const base = process.env.BASE_URL || 'https://course-hub-private-preview.onrender.com'
const out = process.env.OUT_DIR
const phase = process.env.PHASE || 'after'
function shellState(document = globalThis.document, innerWidth = globalThis.innerWidth) {
        const h = document.querySelector('[data-site-header]'), c = h?.querySelector('[data-site-header-container]'), l = h?.querySelector('#learner-brand')
        const rect = n => n?.getBoundingClientRect() || {x: 0, y: 0, width: 0, height: 0}
        return {headers: document.querySelectorAll('[data-site-header]').length, footers: document.querySelectorAll('[data-site-footer]').length,
          breadcrumbs: document.querySelectorAll('[data-site-breadcrumbs]').length, currentBreadcrumb: Boolean(document.querySelector('[data-site-breadcrumbs] [aria-current="page"]')?.textContent),
          logoLoaded: Boolean(l?.querySelector('img')?.complete && l?.querySelector('img')?.naturalWidth > 0),
          logoHref: l?.getAttribute('href'), logoX: rect(l).x, logoY: rect(l).y, containerX: rect(c).x, containerWidth: rect(c).width, headerHeight: rect(h).height,
          overflow: document.documentElement.scrollWidth > innerWidth, controlsOutside: false, duplicateCourses: false,
          mast: Boolean(document.querySelector('header.mast')), innerMenu: Boolean(document.querySelector('main > nav[aria-label="ניווט ראשי"]'))}
}
async function run() {
  assert.ok(out, 'OUT_DIR required')
  assert.equal(base, 'https://course-hub-private-preview.onrender.com')
  const {chromium} = require('/srv/ops/qa/node_modules/playwright')
  fs.mkdirSync(out, {recursive: true})
  const browser = await chromium.launch(chromiumLaunchOptions())
  const report = []
  try {
    const context = await browser.newContext({serviceWorkers: 'block', reducedMotion: 'reduce'})
    await context.route('**/*', route => {
      const r = route.request()
      return allowRequest({url: r.url(), method: r.method(), resourceType: r.resourceType()}, base) ? route.continue() : route.abort()
    })
    const page = await context.newPage()
    for (const width of [390, 1280]) {
      await page.setViewportSize({width, height: 900})
      const response = await page.goto(base + '/systems', {waitUntil: 'networkidle', timeout: 60000})
      assert.equal(response.status(), 200)
      await page.evaluate(async () => {await document.fonts.ready; document.querySelectorAll('img').forEach(n => n.loading = 'eager')})
      await page.waitForFunction(() => [...document.images].every(i => i.complete), {timeout: 30000})
      assert.equal(await page.locator('main').count(), 1)
      assert.equal(await page.locator('h1').count(), 1)
      const state = await page.evaluate(shellState)
      assert.deepEqual(headerFailures(state), [])
      if (phase === 'after') {
        assert.deepEqual(await page.locator('main > section').evaluateAll(ns => ns.map(n => n.id)), ['systems', 'guides', 'explore'])
        assert.equal(await page.locator('#guides .site-card').count(), 1)
        assert.equal(await page.locator('#guides img').count(), 1)
        if (width === 1280) assert.ok(await page.locator('#guides .site-card').evaluate(n => n.getBoundingClientRect().height <= 700), 'desktop guide card remains compact')
        assert.equal(await page.locator('main form, main header, main nav').count(), 0)
        const images = await page.locator('main img').evaluateAll(ns => ns.map(n => ({src: n.src, complete: n.complete, naturalWidth: n.naturalWidth})))
        assert.deepEqual(imageFailures(images), [])
        for (const href of ['/systems/manual-ro-vortex', '/water', '/courses']) {
          const link = page.locator('main a[href="' + href + '"]').last()
          await link.click()
          await page.waitForURL(base + href, {waitUntil: 'domcontentloaded'})
          assert.equal((await context.request.get(page.url())).status(), 200)
          await page.goto(base + '/systems', {waitUntil: 'networkidle'})
        }
      }
      await page.locator('img').evaluateAll(ns => ns.forEach(n => n.loading = 'eager'))
      await page.waitForFunction(() => [...document.images].every(i => i.complete))
      await page.screenshot({path: out + '/' + phase + '-systems-' + width + '.png', fullPage: true})
      report.push({width, phase, shell: true, sections: phase === 'after', images: phase === 'after', clicks: phase === 'after'})
    }
    fs.writeFileSync(out + '/' + phase + '-systems.json', JSON.stringify({ok: true, report}, null, 2))
    console.log(JSON.stringify({ok: true, report}))
  } finally {await browser.close()}
}
module.exports = {shellState}
if (require.main === module) run().catch(e => {console.error(e.message); process.exitCode = 1})
