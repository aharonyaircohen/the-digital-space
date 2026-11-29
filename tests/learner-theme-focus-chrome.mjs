/**
 * Local Chromium check for keyboard-focused MUI button rings.
 * Not part of `npm run test:unit` (no Playwright in CI). Run with:
 *   node tests/learner-theme-focus-chrome.mjs
 * Skips (exit 0) when /usr/bin/google-chrome or playwright-core is missing.
 *
 * Asserts Tab-focused buttons have outline-style != none:
 *   paper: terra #8c482b, night: gold #f1b875
 */
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const chromePath = '/usr/bin/google-chrome'
const playwrightPath = '/workspace/ux-review/node_modules/playwright-core/index.js'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

if (!existsSync(chromePath) || !existsSync(playwrightPath)) {
  console.log('skip: Chrome or playwright-core is not available on this machine')
  process.exit(0)
}

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const { chromium } = require(playwrightPath)

function parseRgb(color) {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16))
  const m = color.trim().match(/^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
  assert.ok(m, `expected a parsed color, got ${color}`)
  return m.slice(1, 4).map(Number)
}

function sameColor(a, b) {
  const [ar, ag, ab] = parseRgb(a)
  const [br, bg, bb] = parseRgb(b)
  return ar === br && ag === bg && ab === bb
}

const outdir = await mkdtemp(join(tmpdir(), 'u2-focus-chrome-'))
const entry = join(outdir, 'entry.tsx')
const bundle = join(outdir, 'fixture.js')
const html = join(outdir, 'index.html')
const tokensCss = await readFile(join(root, 'app/tokens.css'), 'utf8')
await writeFile(entry, `
import { mount } from ${JSON.stringify(join(root, 'tests/learner-theme-contrast-fixture.tsx'))}
const style = document.createElement('style')
style.textContent = ${JSON.stringify(tokensCss)}
document.head.append(style)
mount(document.getElementById('root')!)
`)
await esbuild.build({
  absWorkingDir: root,
  entryPoints: [entry],
  outfile: bundle,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  sourcemap: false,
  alias: {
    'next/navigation': join(root, 'tests/next-navigation-mock.mjs'),
    'next/link': join(root, 'tests/next-navigation-mock.mjs'),
  },
  define: { 'process.env.NODE_ENV': '"test"' },
  logLevel: 'silent',
})
await writeFile(html, `<!doctype html>
<html lang="he" dir="rtl">
  <head><meta charset="utf-8"><title>U2 focus chrome</title></head>
  <body><div id="root"></div><script src="./fixture.js"></script></body>
</html>`)

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
}
const server = createServer(async (req, res) => {
  const name = (req.url || '/').split('?')[0]
  const file = name === '/' || name === '/index.html' ? html : name === '/fixture.js' ? bundle : null
  if (!file) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  const body = await readFile(file)
  res.writeHead(200, { 'content-type': types[name === '/fixture.js' ? '.js' : '.html'] })
  res.end(body)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()

const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, locale: 'he-IL' })
const page = await ctx.newPage()
page.on('pageerror', err => console.error('pageerror', err.message))
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 30000 })
await page.waitForSelector('[data-testid="night-button"]')
await page.waitForSelector('[data-testid="paper-text-button"]')

async function tabTo(testId) {
  const handle = page.locator(`[data-testid="${testId}"]`)
  await handle.focus()
  // Re-enter via keyboard so Chromium applies :focus-visible and MUI adds Mui-focusVisible.
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))
  assert.equal(focused, testId, `expected focus on ${testId}, got ${focused}`)
}

async function ring(testId) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    const s = getComputedStyle(el)
    return {
      outlineStyle: s.outlineStyle,
      outlineColor: s.outlineColor,
      outlineWidth: s.outlineWidth,
      className: el.className,
    }
  }, testId)
}

await tabTo('night-button')
const night = await ring('night-button')
await tabTo('paper-text-button')
const paper = await ring('paper-text-button')

await browser.close()
server.close()

assert.notEqual(night.outlineStyle, 'none', `night outline-style is ${night.outlineStyle}`)
assert.ok(night.outlineStyle && night.outlineStyle !== '', 'night button has an outline-style')
assert.ok(sameColor(night.outlineColor, '#f1b875'), `night ring should be gold #f1b875, got ${night.outlineColor} (class=${night.className})`)

assert.notEqual(paper.outlineStyle, 'none', `paper outline-style is ${paper.outlineStyle}`)
assert.ok(paper.outlineStyle && paper.outlineStyle !== '', 'paper button has an outline-style')
assert.ok(sameColor(paper.outlineColor, '#8c482b'), `paper ring should be terra #8c482b, got ${paper.outlineColor} (class=${paper.className})`)

console.log('ok', { night, paper })
