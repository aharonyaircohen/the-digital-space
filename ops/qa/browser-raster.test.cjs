// Offline synthetic fixture: no staging, credentials, or external network.
'use strict'
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')

const hash = (png) => crypto.createHash('sha256').update(png).digest('hex')

async function runRasterRegression({ launchOptions = chromiumLaunchOptions(), outDir = process.env.RASTER_OUT_DIR } = {}) {
  if (outDir) fs.mkdirSync(outDir, { recursive: true })
  const results = []
  const initialByCell = new Map()
  // Two independent Chromium processes catch differences across launches too.
  for (let repeat = 1; repeat <= 2; repeat++) {
    const browser = await chromium.launch(launchOptions)
    try {
      for (const width of [390, 1280]) {
        for (const theme of ['light', 'dark']) {
          const mobile = width === 390
          const cell = `${width}-${theme}`
          const context = await browser.newContext({
            viewport: { width, height: mobile ? 844 : 800 },
            colorScheme: theme,
          })
          try {
            await context.route('**/*', (route) => route.abort())
            const page = await context.newPage()
            // Fixed geometry/colours reproduce the admin worker alert's rounded
            // border. No text or masks: the entire PNG must remain identical.
            await page.setContent(`<!doctype html><html><body style="margin:0;height:${mobile ? 2100 : 800}px;background:${theme === 'light' ? '#fff' : '#111'}"><div id="alert" style="position:absolute;left:${mobile ? 16 : 60}px;top:${mobile ? 1519 : 489}px;width:${mobile ? 358 : 1160}px;height:48px;box-sizing:border-box;border:1px solid #a4001d;border-radius:4px;background:#fdecef"></div></body></html>`)
            await page.evaluate(() => document.fonts.ready)
            const screenshot = () => page.screenshot({ fullPage: true, animations: 'disabled', timeout: 10000 })
            const initial = await screenshot()
            if (initialByCell.has(cell)) {
              assert.deepEqual(initial, initialByCell.get(cell), `${cell}: initial PNG differs across fresh browsers`)
            } else {
              initialByCell.set(cell, initial)
            }
            const hashes = [hash(initial)]
            if (outDir) fs.writeFileSync(path.join(outDir, `${cell}-browser${repeat}-initial.png`), initial)
            for (let repaint = 1; repaint <= 4; repaint++) {
              await page.locator('#alert').evaluate((alert) => { alert.style.borderColor = '#a4001e' })
              const changed = await screenshot()
              assert.notDeepEqual(changed, initial, `${cell}: repaint must actually alter the visible border`)
              await page.locator('#alert').evaluate((alert) => { alert.style.borderColor = '#a4001d' })
              const restored = await screenshot()
              if (outDir && repaint === 4) fs.writeFileSync(path.join(outDir, `${cell}-browser${repeat}-restored.png`), restored)
              assert.deepEqual(restored, initial, `${cell}: restored PNG differs after repaint ${repaint}`)
              hashes.push(hash(restored))
            }
            results.push({ repeat, width, theme, hashes })
          } finally {
            await context.close()
          }
        }
      }
    } finally {
      await browser.close()
    }
  }
  if (outDir) fs.writeFileSync(path.join(outDir, 'raster-results.json'), JSON.stringify(results, null, 2) + '\n')
  process.stdout.write('PASS raster stability: 4 viewport/theme cells x 5 identical full PNGs x 2 fresh browsers; visible repaint controls differ\n')
  return results
}

module.exports = { runRasterRegression }
if (require.main === module) {
  runRasterRegression().catch((error) => {
    // Avoid dumping entire PNG buffers on assertion failure.
    process.stderr.write(`FAIL raster stability: ${error.message}\n`)
    process.exitCode = 1
  })
}
