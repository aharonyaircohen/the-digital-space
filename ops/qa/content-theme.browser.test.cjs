'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {waitForContentThemeReady, writtenLessonRoute} = require('./content-theme.cjs')

test('mobile readiness uses drawer radios despite a hidden desktop theme trigger', async () => {
  const {chromium} = require('playwright')
  const browser = await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 900}})
    // Entirely local DOM fixture; no service, authentication or network requests.
    await page.setContent(`<button hidden aria-label="ערכת צבעים" aria-haspopup="menu"></button>
      <button id="learner-mobile-nav-trigger" onclick="document.querySelector('#learner-mobile-nav').hidden=false">Navigation</button>
      <div id="learner-mobile-nav" hidden><div role="radiogroup">
      <button role="radio"></button><button role="radio"></button><button role="radio"></button>
      </div></div><main><a href="/learn/4/83">Written lesson</a></main>
      <script>document.addEventListener('keydown', e => {if(e.key==='Escape') document.querySelector('#learner-mobile-nav').hidden=true})</script>`)
    await waitForContentThemeReady(page, 390)
    assert.equal(await page.locator('#learner-mobile-nav').isVisible(), false)
    const links = await page.locator('main a[href]').evaluateAll(nodes => nodes.map(n => n.getAttribute('href')))
    assert.equal(writtenLessonRoute(links), '/learn/4/83')
  } finally {await browser.close()}
})
