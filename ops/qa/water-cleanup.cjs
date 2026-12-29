'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
function approvedOrigin(value) {
  const url = new URL(value)
  assert.equal(url.origin, value)
  assert.ok(url.origin === 'https://course-hub-private-preview.onrender.com' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  return value
}
async function runWaterCleanup() {
  const base = approvedOrigin(process.env.BASE_URL)
  assert.ok(process.env.OUT_DIR, 'OUT_DIR required')
  const {chromium} = require('/srv/ops/qa/node_modules/playwright')
  const browser = await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
  const cells = []
  fs.mkdirSync(process.env.OUT_DIR, {recursive: true})
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
      try {
        await context.addCookies([{name: 'tdspace-theme', value: theme, url: base}])
        await context.addInitScript(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
        await context.route('**/*', route => {
          const request = route.request(), url = new URL(request.url())
          const image = request.resourceType() === 'image' && url.protocol === 'https:' && url.hostname === 'images.unsplash.com'
          return ['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && (url.origin === base || image) ? route.continue() : route.abort()
        })
        const page = await context.newPage(), requests = [], errors = []
        page.on('pageerror', error => errors.push(error.message))
        page.on('response', response => {if (response.url().includes('photo-1505142468610')) requests.push({url: response.url(), status: response.status()})})
        assert.equal((await page.goto(base + '/water', {waitUntil: 'networkidle', timeout: 45000})).status(), 200)
        await page.evaluate(() => document.fonts.ready)
        await page.locator('.site-hero-image').evaluate(image => image.decode())
        await page.locator('.site-hero-media[data-loaded=true] .site-image-credit').waitFor()
        const geometry = await page.evaluate(() => {
          const story = document.querySelector('#water-story'), wrap = story.querySelector('.site-wrap'), heading = story.querySelector('.site-section-heading')
          const image = document.querySelector('.site-hero-image'), shade = document.querySelector('.site-hero-shade')
          return {rtl: document.documentElement.dir, theme: document.documentElement.hasAttribute('data-light') ? 'light' : 'dark',
            overflow: document.documentElement.scrollWidth > innerWidth, wrapWidth: wrap.getBoundingClientRect().width,
            storyWidth: heading.getBoundingClientRect().width, columns: getComputedStyle(wrap).gridTemplateColumns,
            image: {complete: image.complete, naturalWidth: image.naturalWidth, opacity: getComputedStyle(image).opacity},
            shade: getComputedStyle(shade).backgroundImage, background: getComputedStyle(story).backgroundColor}
        })
        assert.equal(geometry.rtl, 'rtl'); assert.equal(geometry.theme, theme); assert.equal(geometry.overflow, false)
        assert.ok(geometry.storyWidth >= geometry.wrapWidth - 1, 'story fills container')
        assert.equal(await page.locator('#water-story .site-pullquote, #water-story .site-actions').count(), 0)
        assert.doesNotMatch(await page.locator('main').innerText(), /פרטים ומועד יפורסמו בהמשך/)
        assert.ok(geometry.image.complete && geometry.image.naturalWidth > 0)
        assert.equal(geometry.image.opacity, '1'); assert.match(geometry.shade, /rgba\(/)
        assert.ok(requests.some(r => r.status === 200), 'actual photo request succeeded')
        assert.equal(await page.locator('.site-image-credit').innerText(), 'Shifaaz shamoon / Unsplash')
        assert.deepEqual(errors, [], 'no browser runtime errors')
        await page.evaluate(() => scrollTo(0, 0))
        const prefix = 'after-water-' + width + '-' + theme
        await page.screenshot({path: path.join(process.env.OUT_DIR, prefix + '.png'), fullPage: true})
        await page.screenshot({path: path.join(process.env.OUT_DIR, prefix + '-viewport.png')})
        // Pixel proof: removing the decoded image must materially change the hero.
        const sharp = require(path.join(process.env.SITE_SOURCE || path.resolve(__dirname, '../..'), 'node_modules/sharp'))
        const hero = page.locator('.site-hero')
        const visiblePixels = await sharp(await hero.screenshot()).removeAlpha().raw().toBuffer()
        await page.locator('.site-hero-image').evaluate(image => {image.style.opacity = '0'})
        const hiddenPixels = await sharp(await hero.screenshot()).removeAlpha().raw().toBuffer()
        await page.locator('.site-hero-image').evaluate(image => {image.style.opacity = ''})
        assert.equal(visiblePixels.length, hiddenPixels.length)
        let changedPixels = 0
        for (let i = 0; i < visiblePixels.length; i += 3) {
          if (Math.abs(visiblePixels[i] - hiddenPixels[i]) + Math.abs(visiblePixels[i + 1] - hiddenPixels[i + 1]) + Math.abs(visiblePixels[i + 2] - hiddenPixels[i + 2]) > 20) changedPixels++
        }
        const photoContribution = changedPixels / (visiblePixels.length / 3)
        assert.ok(photoContribution > 0.1, 'photo visibly contributes to hero pixels')
        // Real network failure: the image/credit disappear and the original gradient returns.
        await page.route('https://images.unsplash.com/**', route => route.abort())
        await page.reload({waitUntil: 'networkidle'})
        await page.locator('.site-hero-media[data-loaded=false]').waitFor()
        assert.equal(await page.locator('.site-image-credit').count(), 0)
        const failed = await page.locator('.site-hero-image').evaluate(image => ({width: image.naturalWidth, opacity: getComputedStyle(image).opacity}))
        assert.equal(failed.width, 0); assert.equal(failed.opacity, '0')
        cells.push({width, theme, geometry, requests, failed, photoContribution, screenshot: prefix + '.png'})
      } finally {await context.close()}
    }
  } finally {await browser.close()}
  fs.writeFileSync(path.join(process.env.OUT_DIR, 'water-cleanup.json'), JSON.stringify({source: 'real-route-read-only', cells}, null, 2))
  console.log('PASS water cleanup: four real route cells, decoded photo, full story width, missing credit on network failure')
}
module.exports = {runWaterCleanup, approvedOrigin}
if (require.main === module) runWaterCleanup().catch(error => {console.error(error); process.exitCode = 1})
