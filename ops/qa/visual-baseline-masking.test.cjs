// Offline real-browser pixel regression. No network, server, login or raw files.
'use strict'
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { captureMaskedScreenshot } = require('./visual-baseline-masking.cjs')

async function run() {
  const browser = await chromium.launch({ headless: true })
  let captures = 0
  try {
    for (const width of [390, 1280]) {
      for (const theme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 1, serviceWorkers: 'block' })
        try {
          await ctx.route('**/*', (route) => route.abort())
          const page = await ctx.newPage()
          await page.setContent(`<html dir="rtl"><body style="margin:0;background:${theme === 'light' ? '#fff' : '#222'};color:red">
            <div class="guide-note" style="position:absolute;left:20px;top:20px;width:90px;font-size:24px"><strong>Synthetic wrapped fixture label</strong></div>
            <p data-testid="account-name-value" style="position:absolute;left:140px;top:30px;margin:0">Synthetic account</p>
            <div style="position:absolute;left:20px;top:1100px" class="guide-note"><strong>Synthetic below viewport</strong></div>
            <div style="height:1200px"></div></body></html>`)
          const boxes = await page.locator('.guide-note strong, [data-testid="account-name-value"]').evaluateAll((els) => els.map((el) => {
            const r = el.getBoundingClientRect()
            return { x: r.x, y: r.y, width: r.width, height: r.height }
          }))
          const screenshot = page.screenshot.bind(page)
          page.screenshot = (options) => {
            assert.equal('path' in options, false)
            assert.equal(options.maskColor, '#000000')
            return screenshot(options)
          }
          for (const fullPage of [true, false]) {
            const { bytes, masking } = await captureMaskedScreenshot(page, { fullPage, publicNameRequired: true, accountNameRequired: true })
            assert.equal(masking.status, 'masked')
            // Decode only the already masked buffer on an in-memory canvas.
            const pixelsOk = await page.evaluate(async ({ base64, boxes, fullPage, theme }) => {
              const img = new Image()
              img.src = `data:image/png;base64,${base64}`
              await img.decode()
              const canvas = document.createElement('canvas')
              canvas.width = img.width; canvas.height = img.height
              const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0)
              for (const r of boxes) {
                if (!fullPage && r.y >= img.height) continue
                const x = Math.ceil(r.x + 1), y = Math.ceil(r.y + 1)
                const w = Math.max(1, Math.floor(r.width - 2)), h = Math.min(Math.max(1, Math.floor(r.height - 2)), img.height - y)
                const data = ctx.getImageData(x, y, w, h).data
                for (let i = 0; i < data.length; i += 4) {
                  if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 0 || data[i + 3] !== 255) return false
                }
              }
              const outside = ctx.getImageData(2, 2, 1, 1).data
              return outside[0] === (theme === 'light' ? 255 : 34) && outside[3] === 255
            }, { base64: bytes.toString('base64'), boxes, fullPage, theme })
            assert.equal(pixelsOk, true)
            captures++
          }
          await page.setContent('<div style="display:none"><p data-testid="account-name-value">Synthetic hidden</p></div>')
          const hidden = await captureMaskedScreenshot(page)
          assert.equal(hidden.masking.status, 'not-needed')
          await page.setContent('<p>No name region</p>')
          await assert.rejects(captureMaskedScreenshot(page, { publicNameRequired: true }), { code: 'name-mask-unresolved' })
          await page.setContent('<p data-testid="account-name-value" style="width:0;height:0">Synthetic</p>')
          await assert.rejects(captureMaskedScreenshot(page, { accountNameRequired: true }), { code: 'name-mask-unresolved' })
        } finally { await ctx.close() }
      }
    }
    process.stdout.write(`PASS: ${captures} masked pixel captures (390/1280, light/dark, fullPage/viewport); fail-closed fixtures; no screenshot files\n`)
  } finally { await browser.close() }
}
run().catch(() => { process.stderr.write('FAIL: synthetic masking fixture\n'); process.exitCode = 1 })
