'use strict'
// Read-only part-1 UI QA; provider/transaction proofs live in the focused DB test.
/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const repo = process.env.REPO_ROOT || path.resolve(__dirname, '../..')
const {chronicDehydrationCopy: copy} = require(path.join(repo, 'site/chronic-dehydration-draft-copy.ts'))
const {chronicDehydrationNotice: notice, chronicDehydrationNoticeTitle: noticeTitle} = require(path.join(repo, 'courses/chronic-dehydration-notice.ts'))
const entry = '/courses/chronic-dehydration-1/enroll'
const base = process.env.SITE_BASE_URL
assert.ok(base && (new URL(base).hostname === '127.0.0.1' || base === 'https://course-hub-private-preview.onrender.com'))
const out = process.env.SITE_SHOTS
assert.ok(out && path.isAbsolute(out))
;(async () => {
  fs.mkdirSync(out, {recursive: true})
  const browser = await chromium.launch(chromiumLaunchOptions())
  const cells = []
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
      await context.addCookies([{name: 'tdspace-theme', value: theme, url: base}])
      await context.addInitScript(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
      await context.route('**/*', route => {
        const req = route.request(), url = new URL(req.url())
        return ['GET', 'HEAD'].includes(req.method()) && url.origin === new URL(base).origin ? route.continue() : route.abort()
      })
      const page = await context.newPage()
      for (const surface of ['courses', 'home']) {
        const response = await page.goto(base + (surface === 'home' ? '/' : '/courses'), {waitUntil: 'networkidle', timeout: 60000})
        assert.equal(response.status(), 200)
        const action = page.locator(`.site-course-card a[href="${entry}"]`)
        assert.equal(await action.count(), 1)
        const card = page.locator('.site-course-card').filter({has: page.locator(`a[href="${entry}"]`)})
        assert.ok((await card.innerText()).includes(copy['card.title']))
        assert.ok((await card.innerText()).includes(copy['card.description']))
        assert.ok((await card.innerText()).includes(copy['card.statusLabel']))
        assert.equal(await card.locator('.site-course-action small').count(), 0)
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await page.screenshot({path: path.join(out, `${surface}-${width}-${theme}.png`), fullPage: true})
        await action.click()
        await page.waitForURL('**' + entry)
        assert.equal(await page.locator('main h1').innerText(), copy['entry.title'])
        assert.equal(await page.locator('main h2').innerText(), noticeTitle)
        const mainText = await page.locator('main').innerText()
        for (const paragraph of notice) assert.ok(mainText.includes(paragraph))
        const button = page.getByRole('button', {name: copy['entry.button'], exact: true})
        assert.equal(await button.count(), 1)
        assert.equal(await button.locator('..').getAttribute('method'), 'post')
        assert.equal(await button.locator('..').getAttribute('action'), '/auth/google/attempt?next=' + encodeURIComponent(entry))
        assert.ok((await page.locator('main').innerText()).includes(copy['entry.body']))
        const box = await button.boundingBox()
        assert.ok(box.height >= 44 && box.width >= 44)
        await button.focus()
        assert.ok(await button.evaluate(el => el === document.activeElement))
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        assert.ok(!page.url().includes('masa-banishima'))
      }
      await page.screenshot({path: path.join(out, `entry-${width}-${theme}.png`), fullPage: true})
      cells.push({width, theme, surfaces: ['courses', 'home', 'entry'], provider: 'not invoked', mutations: 0})
      await context.close()
    }
    fs.writeFileSync(path.join(out, 'ui-results.json'), JSON.stringify({ok: true, mode: 'owned local app / read-only', cells}, null, 2))
    console.log('PASS 390/1280 light/dark RTL: both cards, entry navigation, POST form, notice, focus, 44px targets, no overflow')
  } finally {await browser.close()}
})().catch(error => {console.error(error.message); process.exitCode = 1})
