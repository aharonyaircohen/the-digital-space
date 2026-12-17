'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const path = require('node:path')
const theme = require('./theme-icon-only.cjs')
const {Q2C_runMenuFocusCase} = require('./q2-menu-focus.cjs')

test('existing mandatory helpers exercise the real shared header menus', {timeout: 75000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({
    absWorkingDir: root, stdin: {contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {LearnerTheme} from './app/(learner)/_components/learner-theme'; import {SiteHeader} from './app/(learner)/_components/site-header'; createRoot(document.getElementById('root')).render(<LearnerTheme><SiteHeader signedIn={location.search.includes('signedIn')} publicPreview={location.search.includes('publicPreview')} links={[{href:'/courses',label:'קורסים'},{href:'/water',label:'מים'}]}/><main style={{height:500}}>Fixture</main></LearnerTheme>);`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'browser', jsx: 'automatic',
    alias: {'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'), 'next/link': path.join(root, 'tests/next-navigation-mock.mjs')},
    define: {'process.env.NODE_ENV': '"test"'}, logLevel: 'silent',
  })
  const tokens = require('node:fs').readFileSync(path.join(root, 'app/tokens.css'), 'utf8')
  const server = http.createServer((req, res) => {
    if (req.url === '/courses/masa-banishima/mark.svg') {res.setHeader('Content-Type', 'image/svg+xml'); res.end(require('node:fs').readFileSync(path.join(root, 'public/courses/masa-banishima/mark.svg')))}
    else if (req.url === '/fixture.js') {res.setHeader('Content-Type','text/javascript'); res.end(built.outputFiles[0].contents)}
    else {res.setHeader('Content-Type','text/html'); res.end('<html dir="rtl"><style>' + tokens + '</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>')}
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    for (const width of [320,390,1280]) for (const state of ['', '?signedIn', '?publicPreview']) {
      const page = await browser.newPage({viewport: {width,height:844}})
      await page.goto(baseUrl + state)
      await page.waitForFunction(() => document.querySelector('button[aria-label="ערכת צבעים"]')?.disabled === false)
      assert.equal(await page.locator('[data-site-header]').count(), 1)
      assert.equal(await page.locator('#learner-brand').getAttribute('href'), '/')
      await page.locator('#learner-brand img').evaluate(async image => {await image.decode()})
      assert.equal(await page.locator('#learner-brand img').evaluate(image => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0), true)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      for (const button of await page.locator('[data-site-header] button:visible').all()) {
        assert.ok(await button.getAttribute('aria-label'))
        assert.equal((await button.innerText()).trim(), '')
        const box = await button.boundingBox()
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.height === 44)
      }
      const trigger = page.locator('button[aria-label="ערכת צבעים"]')
      await trigger.hover()
      assert.equal(await page.locator('#site-theme-menu').count(), 0)
      await trigger.click()
      await page.locator('#site-theme-menu').waitFor()
      await trigger.click()
      await page.locator('#site-theme-menu').waitFor({state: 'detached'})
      await trigger.click()
      await page.mouse.click(1, 1)
      await page.locator('#site-theme-menu').waitFor({state: 'detached'})
      await theme.waitForThemeReady(page)
      await theme.runThemeMenuKeyboard(page)
      await theme.runThemeIconOnly({page})
      await page.close()
    }
    const records = []
    await Q2C_runMenuFocusCase({browser, baseUrl, landingPath:'/', target:'staging', outDir:process.env.TMPDIR,
      record:r => records.push(r), note:()=>{}, redact:s=>s, screenshot:async()=>null, installNetworkGuard:async()=>{}})
    assert.equal(records.length,4)
    assert.deepEqual(records.filter(r=>!r.ok),[])
  } finally {await browser.close(); await new Promise(resolve=>server.close(resolve))}
})
