'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const { safeConsole: console } = sanitizer
// CHI9: offline RTL marketing color regression; optional synthetic HTML fixture. No app requests or PII.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const [baseTokens, baseDesign, repo, output, fixturePath, extraStylesPath, baseFixturePath] = process.argv.slice(2)
if (![baseTokens, baseDesign, repo, output].every(Boolean)) throw new Error('Expected base tokens, base design, repo root, output directory')
const tokensOnly = fixturePath && fs.readFileSync(fixturePath, 'utf8').includes('data-chi9-tokens-only')
const styles = [
  fs.readFileSync(baseTokens, 'utf8') + (tokensOnly ? '' : fs.readFileSync(baseDesign, 'utf8')),
  fs.readFileSync(path.join(repo, 'app/tokens.css'), 'utf8') + (tokensOnly ? '' : fs.readFileSync(path.join(repo, 'public/courses/masa-banishima/design.css'), 'utf8')),
]
if (extraStylesPath) {
  const extra = fs.readFileSync(extraStylesPath, 'utf8')
  styles[0] += extra
  styles[1] += extra
}
// Sample MUI's settled states, independent of transition-frame scheduling.
if (tokensOnly) for (let index = 0; index < styles.length; index++) styles[index] += '\n*,*::before,*::after{transition:none!important;animation:none!important}'
// Synthetic content intentionally avoids the public name that blocks actual-page captures.
const fixture = fixturePath ? fs.readFileSync(fixturePath, 'utf8') : `<main class="hero"><div class="frame hero-body"><div class="hero-copy">
<h1>דוגמה <em>למסע</em></h1><p class="hero-name">כותרת לדוגמה</p>
<p class="hero-questions">שאלה לדוגמה</p><p class="hero-sub">טקסט לדוגמה</p>
<a class="button primary" href="#sample">המשך</a></div><div class="hero-visual"><figure class="hero-art">
<img alt="" width="440" height="350" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 440 350'%3E%3Ccircle cx='220' cy='175' r='170' fill='currentColor'/%3E%3C/svg%3E">
</figure></div></div></main><h1 id="sample"><em>דוגמה מחוץ למסע</em></h1>`
const properties = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderBottomColor', 'borderLeftColor', 'borderRightColor', 'boxShadow', 'outlineColor', 'maskImage', 'opacity', 'fill', 'stroke', 'accentColor', 'stopColor', 'stopOpacity', 'strokeOpacity']
async function snapshot(page) {
  return page.evaluate(properties => [...document.querySelectorAll('body *')].flatMap(element => ['', '::before', '::after'].map(pseudo => {
    const style = getComputedStyle(element, pseudo || null)
    const rect = element.getBoundingClientRect()
    return { tag: element.tagName, class: typeof element.className === 'string' ? element.className.replace(/\bcss-[\w-]+/g, '').trim() : element.className.baseVal, pseudo,
      colors: Object.fromEntries(properties.map(property => [property, style[property]])),
      rect: [rect.x, rect.y, rect.width, rect.height] }
  })), properties)
}
// Keep full initial evidence; hash subsequent exact snapshots to bound memory
// when actual component fixtures contain many controls and repeated state probes.
async function stateSnapshot(page) {
  return createHash('sha256').update(JSON.stringify(await snapshot(page))).digest('hex')
}
async function main() {
  fs.mkdirSync(output, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const results = []
  try {
    for (const width of [390, 1280]) {
      for (const theme of ['dark', 'light']) {
        const records = []
        for (const [index, css] of styles.entries()) {
          const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce', colorScheme: theme })
          try {
            await context.route('**/*', route => route.abort())
            const page = await context.newPage()
            await page.setContent(`<html dir="rtl" data-${theme}><head><meta charset="utf-8"><style>${css}</style></head><body>${index === 0 && baseFixturePath ? fs.readFileSync(baseFixturePath, 'utf8') : fixture}</body></html>`)
            await page.evaluate(() => document.fonts.ready)
            // Resolve lazy thumbnail failures under the existing all-request abort
            // guard before measuring; scrolling must not change image load state.
            await page.evaluate(async () => {
              await Promise.all([...document.images].map(image => {
                image.loading = 'eager'
                return image.decode().catch(() => {})
              }))
            })
            const initial = await snapshot(page)
            const png = await page.screenshot({ path: path.join(output, `${index === 0 ? 'base' : 'migrated'}-${width}-${theme}.png`), animations: 'disabled', fullPage: true })
            // SSR controls start disabled. Fixture-only state probes retain that initial
            // evidence, then expose enabled styles without running application effects.
            if (await page.locator('[data-chi9-control-states]').count()) await page.evaluate(() => {
              for (const control of document.querySelectorAll('[data-chi9-control-states] :disabled')) {
                control.disabled = false
                control.classList.remove('Mui-disabled')
                // MUI SSR also suppresses disabled buttons in keyboard navigation.
                if (control.matches('button')) control.tabIndex = 0
              }
            })
            // Native FAQ keyboard toggles must preserve both closed/open rendering.
            const detailsStates = []
            for (const summary of await page.locator('summary').all()) {
              await summary.focus()
              const wasOpen = await summary.evaluate(el => el.parentElement.open)
              await page.keyboard.press('Enter')
              assert.equal(await summary.evaluate(el => el.parentElement.open), !wasOpen)
              const toggled = await stateSnapshot(page)
              const toggledPng = await page.screenshot({ animations: 'disabled', fullPage: true })
              await page.keyboard.press('Enter')
              assert.equal(await summary.evaluate(el => el.parentElement.open), wasOpen)
              detailsStates.push({ toggled, toggledPng, restored: await stateSnapshot(page) })
            }
            // Reset tab order after native details checks; links precede summaries in fixtures.
            if (detailsStates.length) await page.evaluate(() => {
              document.activeElement.blur()
              const start = document.createElement('span')
              start.tabIndex = -1
              document.body.prepend(start)
              start.focus()
              start.remove()
            })
            // Capture hover and keyboard states for every fixture control before changing theme.
            const interactions = []
            for (const link of await page.locator('a:visible, button:visible:enabled, input:visible:enabled').all()) {
              await link.hover()
              const hover = await stateSnapshot(page)
              await page.mouse.move(0, 0)
              interactions.push({ hover })
            }
            // Exercise the existing native keyboard focus ring and live theme cascade.
            const focus = []
            // Native radio groups have one tab stop. Follow the browser's actual
            // order rather than assuming every enabled input receives a separate Tab.
            const seen = new Set()
            const limit = await page.locator('a, button, input, select, textarea, [tabindex]').count() + 2
            for (let step = 0; step < limit; step++) {
              await page.keyboard.press('Tab')
              const state = await page.evaluate(() => {
                const el = document.activeElement
                return { index: [...document.querySelectorAll('body *')].indexOf(el), outline: getComputedStyle(el).outline }
              })
              if (state.index < 0 || seen.has(state.index)) break
              seen.add(state.index)
              focus.push({ ...state, rendering: await stateSnapshot(page) })
            }
            assert.ok(focus.length, 'fixture has keyboard tab stops')
            // Every visible enabled fixture button must be reached, including
            // responsive navigation in each override variant. Radio groups keep
            // their native single tab stop and are not counted as buttons.
            const expectedButtons = await page.locator('[data-chi9-control-states] button:visible:enabled').evaluateAll(elements =>
              elements.map(el => ({ index: [...document.querySelectorAll('body *')].indexOf(el),
                fixture: el.closest('[data-fixture]').getAttribute('data-fixture'), label: el.textContent.trim() })))
            for (const button of expectedButtons) assert.ok(seen.has(button.index),
              `${width}/${theme} fixture ${button.fixture} keyboard missed button ${button.index}: ${button.label}`)
            const opposite = theme === 'dark' ? 'light' : 'dark'
            await page.evaluate(({ theme, opposite }) => {
              document.documentElement.removeAttribute(`data-${theme}`)
              document.documentElement.setAttribute(`data-${opposite}`, '')
            }, { theme, opposite })
            const switched = await stateSnapshot(page)
            records.push({ initial, focus, interactions, switched, detailsStates, png })
            sanitizer.writeJsonFile(path.join(output, `${index === 0 ? 'base' : 'migrated'}-${width}-${theme}.json`), { initial, focus, interactions, switched, detailsStates })
          } finally { await context.close() }
        }
        assert.deepEqual(records[1].detailsStates, records[0].detailsStates, `${width}/${theme} native details keyboard toggles`)
        assert.deepEqual(records[1].initial, records[0].initial, `${width}/${theme} initial computed colors/geometry`)
        assert.deepEqual(records[1].interactions, records[0].interactions, `${width}/${theme} link hover`)
        assert.deepEqual(records[1].focus, records[0].focus, `${width}/${theme} keyboard focus`)
        assert.deepEqual(records[1].switched, records[0].switched, `${width}/${theme} live theme switch`)
        assert.deepEqual(records[1].png, records[0].png, `${width}/${theme} exact screenshot bytes`)
        results.push({ width, theme, computedEqual: true, keyboardEqual: true, hoverEqual: true, themeSwitchEqual: true, pngBytesEqual: true })
      }
    }
  } finally { await browser.close() }
  sanitizer.writeJsonFile(path.join(output, 'result.json'), { fixtureOnly: true, actualPagePrivacyGap: true, results })
  console.log('PASS: 4 marketing fixture cells, exact computed values/geometry/PNGs, keyboard focus and live theme switch')
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
