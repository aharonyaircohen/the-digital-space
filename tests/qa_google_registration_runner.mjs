// Run with the existing Playwright installation; never installs or changes /srv/ops/qa.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'

const require = createRequire('/srv/ops/qa/package.json')
const {chromium} = require('playwright')
const origin = new URL(process.env.QA_ORIGIN || 'http://127.0.0.1:8866').origin
const out = process.env.QA_SCREENSHOT_DIR
assert.ok(out && path.isAbsolute(out), 'QA_SCREENSHOT_DIR must be an absolute job-owned evidence directory')
await mkdir(out, {recursive: true})
const browser = await chromium.launch({headless: true})
try {
  for (const width of [390, 1280]) {
    for (const entry of ['login-first', 'course-first']) {
      const context = await browser.newContext({viewport: {width, height: 900}})
      try {
        let oauth
        // Stop BEFORE contacting Google; retain only the public routing evidence.
        await context.route('https://accounts.google.com/**', async route => {
          const url = new URL(route.request().url())
          oauth = {host: url.host, path: url.pathname, callback: url.searchParams.get('redirect_uri')}
          await route.abort()
        })
        const page = await context.newPage()
        await page.goto(origin + (entry === 'login-first' ? '/login' : '/courses/masa-banishima'), {waitUntil: 'networkidle', timeout: 30000})
        if (entry === 'course-first') {
          assert.ok(await page.locator('body').innerText().then(text => text.includes('520')))
          await page.locator('a.save-spot').first().click({timeout: 15000})
          await page.waitForURL(url => url.pathname === '/login', {timeout: 15000})
          assert.equal(new URL(page.url()).searchParams.get('next'), '/courses/masa-banishima/consent')
        }
        await page.screenshot({path: path.join(out, `${entry}-${width}.png`), fullPage: true})
        await page.locator('form[action^="/auth/google/attempt"] button').click({timeout: 15000, noWaitAfter: true})
        await assert.doesNotReject(async () => {
          for (let attempt = 0; attempt < 50 && !oauth; attempt++) await new Promise(resolve => setTimeout(resolve, 100))
          assert.ok(oauth, 'Google start was intercepted')
        })
        assert.equal(oauth.host, 'accounts.google.com')
        assert.equal(oauth.path, '/o/oauth2/v2/auth')
        assert.equal(oauth.callback, origin + '/auth/google/callback')
        console.log(JSON.stringify({entry, width, ...oauth}))
      } finally { await context.close() }
    }
  }
} finally { await browser.close() }
