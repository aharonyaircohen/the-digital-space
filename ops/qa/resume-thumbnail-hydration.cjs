'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const Module = require('node:module')

// Real SSR markup is loaded and image requests settle before React is allowed to hydrate.
async function buildHydrationFixture(repo, build) {
  const fixture = path.join(repo, 'tests/resume-thumbnail-hydration-fixture.tsx')
  const common = { bundle: true, write: false, jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' } }
  const server = await build({ ...common, platform: 'node', format: 'cjs',
    external: ['react', 'react-dom', 'react-dom/client', 'react-dom/server', 'react/jsx-runtime'],
    stdin: { contents: `import {renderToString} from 'react-dom/server'; import {HydrationFixture} from ${JSON.stringify(fixture)}; module.exports=renderToString(<HydrationFixture/>);`, resolveDir: repo, loader: 'tsx' } })
  const mod = new Module(path.join(repo, 'ops/qa/thumbnail-ssr.cjs'))
  mod.filename = path.join(repo, 'ops/qa/thumbnail-ssr.cjs')
  mod.paths = Module._nodeModulePaths(repo)
  mod._compile(server.outputFiles[0].text, mod.filename)
  const client = await build({ ...common, platform: 'browser', format: 'iife',
    stdin: { contents: `import {hydrate} from ${JSON.stringify(fixture)}; hydrate(document.querySelector('main'),()=>{window.hydratedClicks=(window.hydratedClicks||0)+1});`, resolveDir: repo, loader: 'tsx' } })
  return { html: mod.exports, script: client.outputFiles[0].text }
}

async function checkHydration({ context, fixture, tokens, width, mode, outDir }) {
  const results = []
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=', 'base64')
  for (const state of ['404', 'network', 'success', 'pending']) {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', () => errors.push('hydration runtime error'))
    let release
    const pending = new Promise(resolve => { release = resolve })
    await page.route('https://i.ytimg.com/**', async route => {
      if (state === 'pending') await pending
      if (state === 'network') return route.abort('failed')
      return route.fulfill(state === '404' ? { status: 404, body: '' } : { status: 200, contentType: 'image/png', body: png })
    })
    try {
      await page.setContent(`<html dir="rtl" data-${mode}><body><h1>KOD-111 SYNTHETIC SSR</h1><main>${fixture.html}</main></body></html>`, { waitUntil: 'domcontentloaded' })
      await page.addStyleTag({ content: tokens })
      await page.waitForFunction(pending => document.images.length === 3 && [...document.images].every(img => pending ? !img.complete : img.complete), state === 'pending')
      const before = await page.locator('main img').evaluateAll(nodes => nodes.map(img => ({ complete: img.complete, naturalWidth: img.naturalWidth })))
      assert.ok(before.every(img => state === 'success' ? img.naturalWidth > 0 : img.naturalWidth === 0))
      await page.addScriptTag({ content: fixture.script })
      await page.getByRole('button', { name: /להמשיך:/ }).click()
      await page.waitForFunction(() => window.hydratedClicks === 1)
      const failed = ['404', 'network'].includes(state)
      if (failed) {
        await page.waitForFunction(() => document.querySelectorAll('main img').length === 0, null, { timeout: 5000 })
        assert.equal(await page.locator('[data-variant] span[aria-hidden=true]').count(), 3)
      } else {
        assert.equal(await page.locator('main img').count(), 3, 'successful and pending images survive hydration')
      }
      release()
      if (!failed) await page.waitForFunction(() => [...document.images].every(img => img.complete && img.naturalWidth > 0))
      const attributes = await page.locator('[data-variant]').evaluateAll(nodes => nodes.map(node => {
        const art = node.querySelector('img, span[aria-hidden=true]'), rect = art.getBoundingClientRect()
        return { variant: node.dataset.variant, width: rect.width, height: rect.height, decorative: art.getAttribute('alt') === '' || art.getAttribute('aria-hidden') === 'true' }
      }))
      for (const art of attributes) {
        const expected = art.variant === 'row' ? 80 : (art.variant === 'card' ? 160 : 72) * (width < 600 ? 0.7 : 1)
        assert.ok(art.decorative && Math.abs(art.width - expected) < 1 && Math.abs(art.height / art.width - 9 / 16) < 0.03)
      }
      assert.deepEqual(errors, [], 'SSR and hydration match without runtime errors')
      const shot = `synthetic-ssr-${width}-${mode}-${state}.png`
      await page.screenshot({ path: path.join(outDir, shot), fullPage: true })
      results.push({ evidence: 'synthetic-ssr-hydration', width, mode, state, before, hydratedClicks: 1, attributes, shot })
    } finally { release(); await page.close() }
  }
  return results
}
module.exports = { buildHydrationFixture, checkHydration }
