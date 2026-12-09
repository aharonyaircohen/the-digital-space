'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const { safeConsole: console } = sanitizer
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { build } = require('esbuild')
const { chromium } = require('/srv/ops/qa/node_modules/playwright')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')
const baseSHA = '8738c107206f1a12ec40bfa2380340c906d18c37'
const [repo, output] = process.argv.slice(2)
const hash = data => createHash('sha256').update(data).digest('hex')

async function snapshot(page) {
  return page.evaluate(() => [...document.querySelectorAll('html,body,body *')]
    .filter(el => !['SCRIPT', 'STYLE'].includes(el.tagName))
    .flatMap(el => ['', '::before', '::after'].map(pseudo => {
      const style = getComputedStyle(el, pseudo || null), rect = el.getBoundingClientRect()
      return {tag: el.tagName, pseudo, colors: Object.fromEntries([
        'color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor',
        'borderBottomColor', 'borderLeftColor', 'outlineColor', 'outlineStyle', 'outlineWidth',
        'boxShadow', 'opacity', 'colorScheme', 'fill', 'stroke',
      ].map(key => [key, style[key]])), rect: [rect.x, rect.y, rect.width, rect.height],
      focused: el === document.activeElement}
    })))
}
async function main() {
  assert.ok(repo && output, 'Expected repository and output directory')
  fs.mkdirSync(output, {recursive: true})
  const baselineHashes = {}
  for (const [name, original] of [['unsubscribe-view', 'app/emails/unsubscribe/view.ts'], ['email-render', 'emails/render.ts']]) {
    const source = fs.readFileSync(path.join(repo, `tests/fixtures/b2/${name}.ts.txt`))
    assert.equal(hash(source), hash(execFileSync('git', ['show', `${baseSHA}:${original}`], {cwd: repo})), original)
    baselineHashes[original] = hash(source)
  }
  const { baseModule } = await import(pathToFileURL(path.join(repo, 'tests/b2-base.mjs')).href)
  const before = await baseModule('unsubscribe-view', 'app/emails/unsubscribe/view.ts')
  // Bundle the actual SSR renderer and its embedded token dependency. Import the
  // artifact from disk: runtime has no source CSS dependency or custom loader.
  const bundled = await build({entryPoints:[path.join(repo, 'app/emails/unsubscribe/view.ts')], bundle:true, platform:'node', format:'esm', write:false})
  const bundledPath = path.join(output, 'view-bundled.mjs')
  fs.writeFileSync(bundledPath, bundled.outputFiles[0].contents)
  const after = await import(pathToFileURL(bundledPath).href)
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = []
  try {
    for (const width of [390, 1280]) for (const mode of ['auto-light', 'auto-dark', 'explicit-light', 'explicit-dark']) {
      const theme = mode.endsWith('light') ? 'light' : 'dark'
      const system = mode.startsWith('auto') ? theme : theme === 'light' ? 'dark' : 'light'
      for (const response of ['confirmResponse', 'successResponse', 'alreadyResponse', 'invalidResponse', 'errorResponse']) {
        const records = []
        for (const [index, renderer] of [before, after].entries()) {
          const context = await browser.newContext({viewport:{width, height:844}, colorScheme:system, reducedMotion:'reduce', locale:'he-IL'})
          const failures = [], unexpectedRequests = []
          const html = await renderer[response]('/emails/unsubscribe?u=synthetic&t=fixture').text()
          const assets = new Set(['/courses/masa-banishima/mark.svg', ...['journey-serif', 'journey-serif-latin', 'journey-sans', 'journey-sans-latin'].map(name => `/courses/masa-banishima/fonts/${name}.woff2`)])
          const documentURL = 'https://b2.invalid/fixture'
          await context.route('**/*', route => {
            const request = route.request(), url = new URL(request.url())
            if (request.method() === 'GET' && request.url() === documentURL)
              return route.fulfill({contentType:'text/html; charset=utf-8', body:html})
            if (request.method() === 'GET' && url.origin === 'https://b2.invalid' && assets.has(url.pathname))
              return route.fulfill({contentType:url.pathname.endsWith('.svg') ? 'image/svg+xml' : 'font/woff2', body:fs.readFileSync(path.join(repo, 'public', url.pathname))})
            unexpectedRequests.push({method:request.method(), url:request.url()})
            return route.abort()
          })
          if (mode.startsWith('explicit')) await context.addCookies([{name:'tdspace-theme', value:theme, url:documentURL}])
          const page = await context.newPage()
          page.on('pageerror', error => failures.push(error.message))
          page.on('console', message => {if (message.type() === 'error') failures.push(message.text())})
          const prefix = `${response}-${width}-${mode}`, states = []
          async function capture(name) {
            await page.evaluate(() => document.fonts.ready)
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
            const computed = await snapshot(page)
            const png = await page.screenshot({fullPage:true, animations:'disabled'})
            const filename = `${prefix}-${name}-${index === 0 ? 'before' : 'after'}`
            fs.writeFileSync(path.join(output, filename + '.png'), png)
            sanitizer.writeTextFile(path.join(output, filename + '.json'), JSON.stringify(computed, null, 2))
            states.push({name, computed, png:hash(png)})
          }
          try {
            await page.goto(documentURL)
            assert.equal(await page.locator(`html[data-${theme}]`).count(), 1)
            await capture('normal')
            for (const selector of ['.button.primary', '.button.secondary', '.help a', 'header .brand']) {
              if (!await page.locator(selector).count()) continue
              await page.locator(selector).hover()
              await capture('hover-' + selector.replace(/[^\w]/g, '-'))
            }
            await page.mouse.move(0, 0)
            const focusCount = await page.locator('a,button').count()
            for (let tab = 0; tab < focusCount; tab++) {
              await page.keyboard.press('Tab')
              assert.ok(await page.evaluate(() => document.activeElement.matches(':focus-visible')), 'keyboard focus visible')
              await capture('focus-' + tab)
            }
            // Live OS changes and storage events exercise the unmodified prepaint runtime.
            await page.evaluate(() => {
              document.cookie = 'tdspace-theme=system; path=/'
              localStorage.setItem('tdspace-preview-theme', 'system')
              window.dispatchEvent(new StorageEvent('storage', {key:'tdspace-preview-theme', newValue:'system'}))
            })
            for (const next of ['dark', 'light', 'dark']) {
              await page.emulateMedia({colorScheme:next})
              await page.waitForFunction(value => document.documentElement.hasAttribute('data-' + value), next)
              await capture('switch-' + next + '-' + states.length)
            }
            // CSS-only automatic fallback must work even when prepaint JS cannot run.
            await page.evaluate(() => {document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.style.colorScheme = ''})
            for (const next of ['light', 'dark']) {
              await page.emulateMedia({colorScheme:next})
              await page.waitForFunction(value => document.documentElement.hasAttribute('data-' + value), next)
              await page.evaluate(() => {document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.style.colorScheme = ''})
              await capture('css-auto-' + next)
            }
            assert.deepEqual(failures, [], 'no browser errors')
            assert.deepEqual(unexpectedRequests, [], 'no external requests, stylesheet requests, POSTs or application actions')
            records.push(states)
          } finally {await context.close()}
        }
        assert.deepEqual(records[1], records[0], prefixLabel(width, mode, response))
        results.push({width, mode, response, states:records[0].map(({name,png}) => ({name,png, computedEqual:true, pixelEqual:true})), unexpectedRequests:0, errors:0})
      }
    }
    const baseEmail = await baseModule('email-render', 'emails/render.ts')
    const currentEmail = await import(pathToFileURL(path.join(repo, 'emails/render.ts')).href)
    const vars = {firstName:'נועה <&>', courseTitle:'קורס לדוגמה', courseUrl:'https://example.invalid/course?a=1&b=2', unsubscribeUrl:'https://example.invalid/emails/unsubscribe?u=synthetic&t=fixture'}
    for (const width of [390, 1280]) for (const theme of ['light', 'dark'])
      for (const [variant, optional] of Object.entries({link:{}, button:{ctaLabel:'כניסה <&>', ctaUrl:'{{courseUrl}}'}, unsafe:{ctaLabel:'כפתור', ctaUrl:'javascript:alert(1)'}, empty:{ctaLabel:' ', ctaUrl:null}})) {
        const content = {subject:'שלום {{firstName}}', body:'שלום {{firstName}},\n\nקישור: https://example.invalid/course?a=1&b=2.\nשורה נוספת', ...optional}
        const oldEmail = baseEmail.renderEmail(content, vars), newEmail = currentEmail.renderEmail(content, vars)
        assert.deepEqual(newEmail, oldEmail)
        const records = []
        for (const [index, html] of [oldEmail.html, newEmail.html].entries()) {
          const context = await browser.newContext({viewport:{width,height:844}, colorScheme:theme, reducedMotion:'reduce'})
          const requests = [], errors = [], states = []
          await context.route('**/*', route => {requests.push(route.request().url()); return route.abort()})
          try {
            const page = await context.newPage()
            page.on('pageerror', error => errors.push(error.message))
            page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
            await page.setContent(html)
            const capture = async name => {
              const computed = await snapshot(page), png = await page.screenshot({fullPage:true, animations:'disabled'})
              const filename = `email-${variant}-${width}-${theme}-${name}-${index === 0 ? 'before' : 'after'}`
              fs.writeFileSync(path.join(output, filename + '.png'), png)
              sanitizer.writeTextFile(path.join(output, filename + '.json'), JSON.stringify(computed, null, 2))
              states.push({name,computed,png:hash(png)})
            }
            await capture('normal')
            const links = await page.locator('a').count()
            for (let link = 0; link < links; link++) {
              await page.locator('a').nth(link).hover()
              await capture('hover-' + link)
            }
            await page.mouse.move(0,0)
            for (let tab = 0; tab < links; tab++) {
              await page.keyboard.press('Tab')
              await capture('focus-' + tab)
            }
            assert.deepEqual(requests, [], 'email is entirely inline and no links activated')
            assert.deepEqual(errors, [])
            records.push(states)
          } finally {await context.close()}
        }
        assert.deepEqual(records[1], records[0], `email/${variant}/${width}/${theme}`)
        results.push({width, mode:theme, response:'email-' + variant, states:records[0].map(({name,png}) => ({name,png,computedEqual:true,pixelEqual:true})), unexpectedRequests:0,errors:0})
      }
  } finally {await browser.close()}
  sanitizer.writeTextFile(path.join(output, 'results.json'), JSON.stringify({base:baseSHA, baselineHashes, results}, null, 2))
  console.log('PASS actual standalone SSR before/after: computed colors/geometry and identical PNGs; 390/1280, auto/explicit light/dark, hover/focus/theme switching; zero external requests or POSTs')
}
const prefixLabel = (width, mode, response) => `${width}/${mode}/${response}`
main().catch(error => {console.error(error.stack); process.exitCode = 1})
