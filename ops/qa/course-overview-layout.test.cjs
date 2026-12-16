// Actual component + browser layout regression. Synthetic DOM, all network blocked.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const { inspectOverviewInPage } = require('./visual-baseline-admin.cjs')

async function run() {
  const { loadCourseOverview, overviewScenarios } = await import('../../tests/helpers/course-overview-render.mjs')
  const component = loadCourseOverview(process.env.OVERVIEW_SOURCE ? pathToFileURL(path.resolve(process.env.OVERVIEW_SOURCE)) : undefined)
  const outDir = process.env.OVERVIEW_OUT_DIR
  if (outDir) fs.mkdirSync(outDir, {recursive: true})
  // Match Payload's border-box, mobile font scale and dashboard gutters. Native
  // fieldset min-content sizing is deliberately left intact for the regression.
  const css = `*{box-sizing:border-box}html{font-size:16px}body{margin:0;font-family:Arial,sans-serif}
    .dashboard{padding-inline:32px}a{color:inherit}
    html[data-theme=dark]{background:#222;color:#eee}
    @media(max-width:767px){html{font-size:12px}.dashboard{padding-inline:16px}}`
  const browser = await chromium.launch({headless: true})
  const results = []
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({viewport: {width, height: 844}, reducedMotion: 'reduce'})
      try {
        await page.route('**/*', route => route.abort())
        for (const scenario of overviewScenarios()) {
          await page.setContent(`<!doctype html><html dir="rtl" data-theme="${theme}"><head><style>${css}</style></head><body><main class="dashboard">${component.render(scenario.component, scenario.props)}</main></body></html>`)
          await page.evaluate(() => document.fonts.ready)
          const geometry = await page.locator('fieldset').evaluate(el => {
            const r = el.getBoundingClientRect()
            const parent = el.parentElement.getBoundingClientRect()
            const style = getComputedStyle(el)
            return {left:r.left, right:r.right, parentLeft:parent.left, parentRight:parent.right,
              clientWidth:el.clientWidth, scrollWidth:el.scrollWidth, overflowX:style.overflowX,
              documentWidth:document.documentElement.clientWidth, documentScroll:document.documentElement.scrollWidth}
          })
          assert.ok(geometry.documentScroll <= geometry.documentWidth, `${scenario.key} ${width} ${theme}: document overflow ${JSON.stringify(geometry)}`)
          assert.ok(geometry.left >= geometry.parentLeft && geometry.right <= geometry.parentRight, scenario.key + ': group fits parent')
          assert.equal(geometry.overflowX, 'auto', 'wide tables retain internal scroll')
          if (scenario.key === 'empty' || scenario.key === 'error') {
            assert.equal((await page.evaluate(inspectOverviewInPage)).ok, scenario.key === 'empty', 'empty success accepted; load error refused')
          }
          if (width === 390 && ['compact', 'long', 'full'].includes(scenario.key)) {
            assert.ok(geometry.scrollWidth > geometry.clientWidth, scenario.key + ': table scrolls internally')
            const field = page.locator('fieldset')
            await field.focus()
            await page.keyboard.press('ArrowLeft')
            await page.waitForFunction(() => document.querySelector('fieldset').scrollLeft < 0)
            // Reach both RTL extremes, proving the last and first columns can be read.
            const reachable = await field.evaluate(el => {
              el.scrollLeft = -el.scrollWidth
              const box = el.getBoundingClientRect()
              const last = el.querySelector('thead tr')?.lastElementChild?.getBoundingClientRect()
              const atEnd = !last || (last.left >= box.left && last.left < box.right)
              el.scrollLeft = 0
              const first = el.querySelector('thead tr')?.firstElementChild?.getBoundingClientRect()
              // An unbroken title can itself be wider than the viewport. Its
              // RTL start and the table's opposite edge must both be reachable.
              return atEnd && (!first || (first.right > box.left && first.right <= box.right))
            })
            assert.equal(reachable, true, scenario.key + ': edge columns remain reachable')
          }
          if (scenario.key === 'compact') {
            assert.equal((await page.evaluate(inspectOverviewInPage)).ok, true)
            for (const mutation of [
              el => {el.style.minInlineSize = '2000px'},
              el => {el.style.overflowX = 'hidden'},
              el => {el.tabIndex = -1},
              el => {el.removeAttribute('data-course-overview')},
              el => {el.querySelector('thead th').remove()},
              el => {el.setAttribute('aria-busy', 'true')},
            ]) {
              const original = await page.locator('fieldset').evaluate(el => el.outerHTML)
              await page.locator('fieldset').evaluate(mutation)
              assert.equal((await page.evaluate(inspectOverviewInPage)).ok, false, 'admin E2E refuses broken overview')
              await page.locator('fieldset').evaluate((el, html) => {el.outerHTML = html}, original)
            }
          }
          if (outDir && scenario.key === 'compact') await page.screenshot({path:path.join(outDir, `overview-${width}-${theme}.png`), fullPage:true, animations:'disabled'})
          results.push({scenario:scenario.key, width, theme, ...geometry})
        }
      } finally {await page.close()}
    }
    if (outDir) fs.writeFileSync(path.join(outDir, 'geometry.json'), JSON.stringify(results, null, 2))
    process.stdout.write(`PASS ${results.length} actual-component layout cases; internal keyboard scrolling and edge columns\n`)
  } finally {await browser.close()}
}
run().catch(error => {process.stderr.write(String(error) + '\n'); process.exitCode = 1})
