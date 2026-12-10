'use strict'

// Offline browser test for CHI-9 post-deploy gate. Uses a local synthetic page
// and the existing Playwright/browser conventions. Never weakens the live gate's
// staging origin guard. Artifacts stay under an explicit output dir.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const test = require('node:test')

const baseline = require('./visual-baseline.cjs')
const gate = require('./chi9-post-deploy-gate.cjs')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')

function hasPlaywright() {
  try {
    const p = process.env.NODE_PATH ? process.env.NODE_PATH.split(path.delimiter)[0] : '/srv/ops/qa/node_modules'
    require.resolve('playwright', { paths: [p, ...(require.resolve.paths('playwright') || [])] })
    return true
  } catch { return false }
}

test('synthetic local browser capture can be compared by the real evaluator', { skip: !hasPlaywright() && 'playwright not installed in this environment' }, async (t) => {
  const playwrightPath = process.env.NODE_PATH ? path.join(process.env.NODE_PATH.split(path.delimiter)[0], 'playwright') : 'playwright'
  const { chromium } = require(playwrightPath)
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-gate-browser-'))
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await ctx.newPage()
    await page.setContent('<!doctype html><html><body style="margin:0;background:#0a141e"><main style="height:844px;width:390px;color:#fff">ok</main></body></html>')
    const buf = await page.screenshot({ fullPage: true })
    const shotPath = path.join(outDir, 'baseline', 'signed-out-home-390-light.png')
    fs.mkdirSync(path.dirname(shotPath), { recursive: true })
    fs.writeFileSync(shotPath, buf)
    // same bytes pass
    const same = gate.comparePngBuffers(buf, Buffer.from(buf))
    assert.equal(same.ok, true)
    // one-pixel diff fails
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page2 = await ctx2.newPage()
    await page2.setContent('<!doctype html><html><body style="margin:0;background:#0a141e"><main style="height:844px;width:390px;color:#fff">ok<div style="position:absolute;left:0;top:0;width:1px;height:1px;background:#010203"></div></main></body></html>')
    const buf2 = await page2.screenshot({ fullPage: true })
    const diff = gate.comparePngBuffers(buf, buf2)
    assert.equal(diff.identicalPixels, false)
    // evaluator path: build a tiny fake candidate manifest for one cell and compare through real evaluator function
    const manifest = { schemaVersion: 1, captures: [{ pageKey: 'signed-out-home', requestedTheme: 'light', width: 390, height: 844, screenshot: 'baseline/signed-out-home-390-light.png', png: { sha256: gate.sha256Buffer(buf) }, ok: true, reasons: [], gap: null, observed: { axeVersion: '4.14.1', wcag: { violations: [], incomplete: [] }, bestPractice: { violations: [], incomplete: [] } } }] }
    // only this single cell exists so evaluator will report missing others; but we can directly compare PNGs via evaluateVisualDiff
    const vis = gate.evaluateVisualDiff({ cell: 'signed-out-home-390-light', baselineBuf: buf, candidateBuf: Buffer.from(buf), allowlistEntries: [] })
    assert.equal(vis.status, 'pass')
    const visBad = gate.evaluateVisualDiff({ cell: 'signed-out-home-390-light', baselineBuf: buf, candidateBuf: buf2, allowlistEntries: [] })
    assert.equal(visBad.status, 'fail')
    await ctx.close(); await ctx2.close();
  } finally {
    await browser.close()
  }
})
