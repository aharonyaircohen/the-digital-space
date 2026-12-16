'use strict'
// Read-only live regression. Run only after the staging stability gate.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
async function run({baseUrl = process.env.BASE_URL, outDir = process.env.OUT_DIR} = {}) {
  assert.equal(baseUrl, 'https://course-hub-private-preview.onrender.com')
  const browser = await require('playwright').chromium.launch(chromiumLaunchOptions())
  const results = []
  try {
    for (const width of [320, 390]) {
      const page = await browser.newPage({viewport: {width, height: 844}, serviceWorkers: 'block'})
      await page.route('**/*', route => {
        const request = route.request()
        return ['GET', 'HEAD'].includes(request.method()) && new URL(request.url()).origin === baseUrl ? route.continue() : route.abort()
      })
      const response = await page.goto(baseUrl + '/', {waitUntil: 'domcontentloaded'})
      assert.equal(response.status(), 200, 'home must return 200')
      const header = page.locator('[data-site-header]')
      assert.equal(await header.count(), 1)
      assert.equal(await header.locator('#learner-brand').getAttribute('href'), '/')
      const image = header.locator('#learner-brand img')
      await image.evaluate(async image => {await image.decode()})
      assert.equal(await image.evaluate(image => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0), true)
      const box = await image.boundingBox()
      assert.ok(box && box.width === 32 && box.height === 32 && box.x >= 0 && box.x + box.width <= width)
      if (outDir) {
        fs.mkdirSync(outDir, {recursive: true})
        const {bytes} = await captureMaskedScreenshot(page, {fullPage: false})
        const crop = await require('sharp')(bytes).extract({left: 0, top: 0, width, height: 120}).toBuffer()
        fs.writeFileSync(path.join(outDir, `home-${width}-header.png`), crop)
      }
      results.push({route: '/', width, loaded: true})
      await page.close()
    }
  } finally {await browser.close()}
  console.log(JSON.stringify({ok: true, results}))
  return results
}
module.exports = {run}
if (require.main === module) run().catch(error => {console.error(error.message); process.exitCode = 1})
