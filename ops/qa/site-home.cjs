'use strict'
// Read-only user regression: no forms, course mutations, or outbound requests.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {chromium} = require('/srv/ops/qa/node_modules/playwright')
const {chromiumLaunchOptions} = require('/srv/ops/qa/browser-launch.cjs')
const {headerFailures} = require('./site-shell.cjs')
const {allowRequest, imageFailures} = require('./site-home-policy.cjs')
const base = process.env.BASE_URL || 'https://course-hub-private-preview.onrender.com'
const out = process.env.OUT_DIR
const phase = process.env.PHASE || 'after'
if (!out) throw Error('OUT_DIR required')
async function state(page) {
  return page.evaluate(() => {
    const h = document.querySelector('[data-site-header]'), c = h?.querySelector('[data-site-header-container]'), logo = h?.querySelector('#learner-brand')
    const rect = n => n?.getBoundingClientRect() || {x: 0, y: 0, width: 0, height: 0}
    const hr = rect(h), cr = rect(c), lr = rect(logo)
    return {headers: document.querySelectorAll('[data-site-header]').length, footers: document.querySelectorAll('[data-site-footer]').length,
      breadcrumbs: document.querySelectorAll('[data-site-breadcrumbs]').length, expectedBreadcrumbs: location.pathname === '/' ? 0 : 1,
      currentBreadcrumb: Boolean(document.querySelector('[data-site-breadcrumbs] a')?.textContent),
      logoHref: logo?.getAttribute('href'), logoX: lr.x, logoY: lr.y, containerX: cr.x, containerWidth: cr.width, headerHeight: hr.height,
      overflow: document.documentElement.scrollWidth > innerWidth, controlsOutside: false, duplicateCourses: false,
      mast: Boolean(document.querySelector('header.mast')), innerMenu: Boolean(document.querySelector('main > nav[aria-label="ניווט ראשי"]'))}
  })
}
async function run() {
  fs.mkdirSync(out, {recursive: true})
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = [], references = {}
  try {
    const context = await browser.newContext({reducedMotion: 'reduce', serviceWorkers: 'block'})
    await context.route('**/*', route => {
      const r = route.request()
      return allowRequest({url: r.url(), method: r.method(), resourceType: r.resourceType()}, base) ? route.continue() : route.abort()
    })
    const page = await context.newPage()
    for (const [name, path] of [['home', '/'], ['course', '/courses/masa-banishima']]) {
      const response = await page.goto(base + path, {waitUntil: 'networkidle', timeout: 60000})
      assert.equal(response.status(), 200)
      for (const width of [390, 1280]) {
        await page.setViewportSize({width, height: 900})
        await page.evaluate(async () => {await document.fonts.ready; scrollTo(0, 0)})
        assert.equal(await page.locator('main').count(), 1)
        assert.equal(await page.locator('h1').count(), 1)
        const s = await state(page)
        assert.deepEqual(headerFailures(s, references[width]), [])
        references[width] ||= s
        if (phase === 'after' && name === 'home') {
          assert.deepEqual(await page.locator('main > section').evaluateAll(ns => ns.map(n => n.id)), ['space', 'explore', 'catalog', 'latest-articles', 'about'])
          assert.equal(await page.locator('#explore .site-card').count(), 3)
          assert.ok(await page.locator('#catalog .site-course-card').count() > 0)
          assert.equal(await page.locator('#latest-articles .site-card').count(), 3)
          assert.ok(await page.locator('#catalog a[href="/courses"]').count())
          assert.ok(await page.locator('#latest-articles a[href="/articles"]').count())
          assert.equal(await page.locator('#results, #how, form').count(), 0)
          const hrefs = await page.locator('#catalog .site-course-card a, #latest-articles .site-card a').evaluateAll(ns => ns.map(n => n.getAttribute('href')))
          for (const href of hrefs) {
            const res = await context.request.get(new URL(href, base).href)
            assert.ok(res.status() < 400, 'card destination ' + href)
          }
        }
        if (phase === 'after' && name === 'course') {
          for (const anchor of ['method', 'how', 'results', 'questions']) assert.equal(await page.locator('.course-overview #' + anchor).count(), 1)
          assert.equal(await page.locator('#details').count(), 1)
          assert.equal(await page.locator('.course-overview .site-stat').count(), 8)
        }
        await page.locator('img').evaluateAll(images => images.forEach(image => {image.loading = 'eager'}))
        await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0), undefined, {timeout: 20000})
        assert.deepEqual(imageFailures(await page.locator('img').evaluateAll(images => images.map(i => ({src: i.src, complete: i.complete, naturalWidth: i.naturalWidth})))), [], 'all branded images must load')
        await page.screenshot({path: out + '/' + phase + '-' + name + '-' + width + '.png', fullPage: true})
        results.push({name, width, status: response.status(), shell: 'PASS'})
      }
    }
    fs.writeFileSync(out + '/' + phase + '.json', JSON.stringify(results, null, 2))
  } finally {await browser.close()}
}
run().catch(e => {console.error(e.message); process.exitCode = 1})
