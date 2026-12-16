'use strict'
// Offline browser regression using the real shared CSS and a portrait asset.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const {chromium} = require('/srv/ops/qa/node_modules/playwright')
const {chromiumLaunchOptions} = require('/srv/ops/qa/browser-launch.cjs')
const cssPath = process.argv[2]
assert.ok(cssPath, 'pass the shared site.css path')
async function run() {
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    const page = await browser.newPage()
    const image = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="2200"><rect width="1200" height="2200" fill="teal"/></svg>')
    const css = fs.readFileSync(cssPath, 'utf8')
    for (const width of [390, 1280]) {
      await page.setViewportSize({width, height: 900})
      await page.setContent('<html dir="rtl"><style>' + css + '</style><div class="site-content"><section class="site-section site-cards"><div class="site-wrap"><div class="site-card-grid"><article class="site-card"><div class="site-card-photo"><img src="' + image + '" width="800" height="680"></div><div class="site-card-content"><h3>Guide title</h3><p>Existing guide description.</p><a href="#guide">Guide</a></div></article></div></div></section></div>')
      await page.locator('img').evaluate(image => image.decode())
      const state = await page.locator('.site-card').evaluate(n => ({height: n.getBoundingClientRect().height, overflow: document.documentElement.scrollWidth > innerWidth, image: n.querySelector('img').getBoundingClientRect().height}))
      assert.ok(state.height <= 700, 'single image card must remain compact: ' + JSON.stringify(state))
      assert.ok(state.image > 100, 'image remains visible')
      assert.equal(state.overflow, false)
      console.log(JSON.stringify({ok: true, width, ...state}))
    }
  } finally {await browser.close()}
}
run().catch(e => {console.error(e.message); process.exitCode = 1})
