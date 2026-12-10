'use strict'
// Offline synthetic evidence. No network, staging, credentials or fixture edits.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const test = require('node:test')
const { chromium } = require('playwright')
const baseline = require('./visual-baseline.cjs')
const gate = require('./chi9-post-deploy-gate.cjs')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')

test('synthetic passing and seeded failing captures at390 and1280', async () => {
  const outDir = process.env.GATE_BROWSER_OUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-gate-browser-'))
  fs.mkdirSync(outDir, { recursive: true })
  const browser = await chromium.launch(chromiumLaunchOptions())
  const evidence = []
  try {
    for (const width of [390, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 844 } })
      try {
        await ctx.route('**/*', route => route.abort())
        const page = await ctx.newPage()
        await page.setContent('<!doctype html><html><body style="margin:0;background:#0a141e;color:white"><h1>SYNTHETIC gate fixture</h1><p>Passing reference; a seeded pixel change must fail.</p></body></html>')
        const passing = await page.screenshot()
        fs.writeFileSync(path.join(outDir, `passing-${width}.png`), passing)
        // Independent same-page capture proves raster equality, not just Buffer copying.
        const identical = await page.screenshot()
        fs.writeFileSync(path.join(outDir, `identical-${width}.png`), identical)
        await page.evaluate(() => {
          const pixel = document.createElement('div')
          pixel.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;background:#010203'
          document.body.append(pixel)
        })
        const failing = await page.screenshot()
        fs.writeFileSync(path.join(outDir, `seeded-failing-${width}.png`), failing)
        assert.equal(baseline.inspectPng(passing).width, width)
        assert.equal(baseline.inspectPng(failing).width, width)
        const cell = `signed-out-home-${width}-light`
        const good = gate.evaluateVisualDiff({ cell, baselineBuf: passing, candidateBuf: identical, allowlistEntries: [] })
        const bad = gate.evaluateVisualDiff({ cell, baselineBuf: passing, candidateBuf: failing, allowlistEntries: [] })
        assert.equal(good.status, 'pass')
        assert.equal(bad.status, 'fail')
        evidence.push({ width, passing: good.status, seeded: bad.status, passingSha256: gate.sha256Buffer(passing), failingSha256: gate.sha256Buffer(failing) })
      } finally { await ctx.close() }
    }
  } finally { await browser.close() }
  fs.writeFileSync(path.join(outDir, 'synthetic-evidence.json'), JSON.stringify(evidence, null, 2) + '\n')
})
