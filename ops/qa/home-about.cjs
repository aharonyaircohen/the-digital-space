'use strict'
// Read-only public Home/About acceptance. Never submits forms or follows contact links.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')

function approvedOrigin(value) {
  const url = new URL(value)
  assert.equal(url.origin, value, 'origin-only URL required')
  assert.ok(url.origin === 'https://course-hub-private-preview.onrender.com' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)), 'staging or loopback only')
  return url.origin
}
const renderedText = text => text.replace(/\*\*(.+?)\*\*/g, '$1')
async function exactVisible(locator, expected) {
  assert.equal(await locator.count(), 1)
  assert.equal(await locator.isVisible(), true)
  assert.equal(await locator.innerText(), renderedText(expected))
}
async function shellGeometry(page, width) {
  const result = await page.evaluate(() => {
    const row = document.querySelector('[data-site-footer-row]')
    const boxes = [...row.children].map(node => node.getBoundingClientRect()).filter(box => box.height > 0)
    const centers = boxes.map(box => box.y + box.height / 2)
    return {rtl: document.documentElement.dir, overflow: document.documentElement.scrollWidth > innerWidth,
      footerItems: boxes.length, rowSpread: Math.max(...centers) - Math.min(...centers),
      canvas: getComputedStyle(document.querySelector('.site-content')).backgroundColor}
  })
  assert.equal(result.rtl, 'rtl')
  assert.equal(result.overflow, false)
  assert.equal(result.footerItems, 4)
  if (width === 1280) assert.ok(result.rowSpread < 2, 'one desktop footer row')
  for (const link of await page.locator('[data-site-footer] a, [data-site-breadcrumbs] a').all()) {
    if (!await link.isVisible()) continue
    const box = await link.boundingBox()
    assert.ok(box.width >= 44 && box.height >= 44, '44px touch target')
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, 'target inside viewport')
  }
  return result
}
async function runHomeAbout({browser, baseUrl, outDir, expected}) {
  const base = approvedOrigin(baseUrl)
  fs.mkdirSync(outDir, {recursive: true})
  const results = []
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
    try {
      await context.addCookies([{name: 'tdspace-theme', value: theme, url: base}])
      await context.addInitScript(mode => {
        localStorage.setItem('tdspace-preview-theme', mode)
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.removeAttribute('data-' + (mode === 'light' ? 'dark' : 'light'))
          document.documentElement.setAttribute('data-' + mode, '')
        })
      }, theme)
      await context.route('**/*', route => {
        const request = route.request(), url = new URL(request.url())
        const read = ['GET', 'HEAD', 'OPTIONS'].includes(request.method())
        const allowed = url.origin === base || (request.resourceType() === 'image' && url.protocol === 'https:' && ['images.unsplash.com', 'images.pexels.com'].includes(url.hostname))
        return read && allowed ? route.continue() : route.abort()
      })
      const page = await context.newPage()
      for (const route of ['/', '/about']) {
        const response = await page.goto(base + route, {waitUntil: 'networkidle', timeout: 45000})
        assert.equal(response.status(), 200)
        await page.evaluate(async () => {await document.fonts.ready; scrollTo(0, 0)})
        assert.equal(await page.locator('main').count(), 1)
        assert.equal(await page.locator('h1').count(), 1)
        if (route === '/') {
          await exactVisible(page.locator('h1'), expected.hero.title)
          await exactVisible(page.locator('.site-hero .site-eyebrow'), expected.hero.eyebrow)
          await exactVisible(page.locator('.site-hero-copy > p:not(.site-eyebrow):not(.site-hero-note)'), expected.hero.body)
          assert.equal(await page.locator('#about').count(), 0)
          assert.equal(await page.locator('main').innerText().then(text => text.includes('נעים להכיר')), false)
          const actions = page.locator('.site-hero .site-actions a')
          assert.equal(await actions.first().getAttribute('href'), '/courses')
          assert.equal((await actions.first().innerText()).replace('↗', '').trim(), expected.hero.primaryLabel)
          assert.equal(await actions.count(), 2, 'both approved Hero actions')
          assert.equal(await actions.nth(1).getAttribute('href'), '/about')
          assert.equal((await actions.nth(1).innerText()).replace('↙', '').trim(), expected.hero.secondaryLabel)
          await exactVisible(page.locator('#catalog .site-section-heading h2'), expected.catalog.title)
          await exactVisible(page.locator('#catalog .site-section-heading p'), expected.catalog.body)
          assert.deepEqual(await page.locator('#catalog .site-card p').allInnerTexts(), expected.catalog.descriptions.map(renderedText))
          const courses = page.locator('#catalog .site-course-card')
          assert.equal(await courses.count(), expected.catalog.descriptions.length)
          for (const card of await courses.all()) {
            assert.ok((await card.locator('.site-course-details > span').nth(1).innerText()).trim())
            assert.equal(await card.locator('.site-course-action a').count(), 1)
          }
          await exactVisible(page.locator('#explore h2'), expected.explore.title)
          assert.equal(await page.locator('#explore .site-card-photo img').count(), 3)
          assert.deepEqual(await page.locator('#explore .site-card h3').allInnerTexts(), expected.explore.entries.map(entry => entry.title))
          assert.deepEqual(await page.locator('#explore .site-card p').allInnerTexts(), expected.explore.entries.map(entry => renderedText(entry.body)))
          assert.deepEqual(await page.locator('#explore .site-card-content > a').allInnerTexts().then(labels => labels.map(label => label.replace('↗', '').trim())), expected.explore.entries.map(entry => entry.linkLabel))
          const anchors = await page.locator('main section[id]').evaluateAll(nodes => nodes.map(node => node.id))
          assert.deepEqual(anchors, ['space', 'explore', 'catalog', 'latest-articles'])
        } else {
          await exactVisible(page.locator('h1'), expected.about.title)
          const paragraphs = page.locator('main p')
          const expectedParagraphs = [...expected.about.paragraphs, expected.about.intro, expected.about.disclaimer, expected.about.closing]
          assert.equal(await paragraphs.count(), expectedParagraphs.length)
          for (const [index, paragraph] of expectedParagraphs.entries()) await exactVisible(paragraphs.nth(index), paragraph)
          assert.deepEqual(await page.locator('main li').allInnerTexts(), expected.about.areas.map(renderedText))
          if (expected.about.areas.length === 0) {
            assert.equal(await page.locator('main ul:empty').count(), 0, 'About has no empty lists when areas is empty')
            const spacing = await page.locator('.site-about > p').evaluateAll(nodes => {
              const [p1, p2, p3] = nodes.map(node => node.getBoundingClientRect())
              return {normal: p2.top - p1.bottom, p2ToP3: p3.top - p2.bottom,
                margin: parseFloat(getComputedStyle(nodes[2]).marginBlockStart)}
            })
            assert.ok(spacing.normal > 0, 'normal paragraph spacing is positive')
            assert.ok(Math.abs(spacing.p2ToP3 - spacing.normal) < 1, 'P2-to-P3 matches normal paragraph spacing')
            assert.ok(Math.abs(spacing.p2ToP3 - spacing.margin) < 1, 'P2-to-P3 uses only the paragraph margin')
          }
          const contact = page.locator('main a[href^="mailto:"]')
          await exactVisible(contact, expected.about.email)
          assert.equal(await contact.getAttribute('href'), 'mailto:' + expected.about.email)
          assert.equal(await contact.getAttribute('dir'), 'ltr')
          assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), base + '/about')
          assert.equal(await page.title(), expected.about.title)
          assert.equal(await page.locator('meta[name="description"]').getAttribute('content'), expected.about.subtitle)
          assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'), base + '/about')
          assert.ok(await page.locator('meta[name="robots"]').getAttribute('content').then(value => value.includes('noindex')))
          const breadcrumb = page.locator('[data-site-breadcrumbs] a')
          assert.equal(await breadcrumb.getAttribute('href'), '/')
          await breadcrumb.click()
          assert.equal(new URL(page.url()).pathname, '/')
          await page.goBack({waitUntil: 'networkidle'})
        }
        assert.equal(await page.locator('[data-site-footer] a[href="/about"]').innerText(), 'אודות')
        const geometry = await shellGeometry(page, width)
        await page.locator('[data-site-footer] a[href="/about"]').click()
        assert.equal(new URL(page.url()).pathname, '/about')
        if (route === '/') await page.goto(base, {waitUntil: 'networkidle'})
        const name = (route === '/' ? 'home' : 'about') + '-' + width + '-' + theme
        const screenshot = await captureMaskedScreenshot(page, {fullPage: true, emailRequired: route === '/about'})
        fs.writeFileSync(path.join(outDir, name + '.png'), screenshot.bytes)
        results.push({route, width, theme, status: 200, geometry, masking: screenshot.masking, screenshot: name + '.png'})
      }
    } finally {await context.close()}
  }
  for (const route of ['/', '/about']) for (const width of [390, 1280]) {
    const pair = results.filter(result => result.route === route && result.width === width)
    assert.notEqual(pair[0].geometry.canvas, pair[1].geometry.canvas, 'light/dark canvas changes')
  }
  fs.writeFileSync(path.join(outDir, 'home-about.json'), JSON.stringify({source: 'public-read-only', cells: results}, null, 2))
  return results
}
module.exports = {runHomeAbout, approvedOrigin}
if (require.main === module) (async () => {
  const root = process.env.SITE_SOURCE || path.resolve(__dirname, '../..')
  const expected = require(path.join(root, 'tests/home-about-expected.cjs'))(root)
  const baseUrl = process.env.BASE_URL
  approvedOrigin(baseUrl)
  assert.ok(process.env.OUT_DIR, 'OUT_DIR required')
  const browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {await runHomeAbout({browser, baseUrl, outDir: process.env.OUT_DIR, expected})}
  finally {await browser.close()}
})().catch(() => {console.error('home-about-qa-failed'); process.exitCode = 1})
