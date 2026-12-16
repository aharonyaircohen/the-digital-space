// Offline browser regression: synthetic content only; always close owned resources.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { chromium } = require('playwright')
const vb = require(process.env.VB_MODULE || './visual-baseline.cjs')
const q2b = require('./q2-focus-rings.cjs')

async function run() {
  const outDir = process.env.READINESS_OUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-readiness-'))
  fs.mkdirSync(path.join(outDir, 'baseline'), { recursive: true })
  const server = http.createServer((req, res) => {
    const query = new URL(req.url, 'http://localhost').searchParams
    const theme = query.get('theme') === 'dark' ? 'dark' : 'light'
    const mode = query.get('mode') || 'late'
    res.setHeader('Content-Type', 'text/html')
    res.end(`<!doctype html><html><head><title>Synthetic fixture</title>
      <style>body{margin:0;background:#b33;color:white;font:24px Arial}html[data-light] body{background:#eee;color:#222}html[data-dark] body{background:#222;color:#eee}button{margin:40px;padding:24px}</style></head>
      <body><h1>Offline synthetic readiness</h1><form><button type="submit" disabled aria-busy="true">Loading</button></form>
      <script>
      window.finishFixture = () => {
        document.documentElement.setAttribute('data-${theme}', '');
        const button = document.querySelector('button'); button.disabled = false;
        button.setAttribute('aria-busy', 'false'); button.textContent = 'Ready';
        window.fixtureReady = true;
      };
      ${mode === 'stuck' ? '' : 'setTimeout(window.finishFixture, 1800);'}
      </script></body></html>`)
  })
  let browser
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true })
    for (const width of [390, 1280]) {
      for (const theme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: theme, serviceWorkers: 'block' })
        try {
          const page = await ctx.newPage()
          await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
          const response = await page.goto(`${origin}/fixture?theme=${theme}`)
          await page.waitForLoadState('networkidle')
          const entry = { ...vb.buildMatrix().find((cell) => cell.width === width && cell.theme === theme),
            pageKey: `synthetic-${width}-${theme}`, routeTemplate: '/fixture', expectedPaths: ['/fixture'] }
          const capture = await vb.buildCapture({ page, response, entry, expectedEmail: 'synthetic@example.invalid', outDir,
            screenshotKind: 'fullPage', consoleErrorCount: () => 0, q2b, baseOrigin: origin })
          assert.ok(capture.screenshot, 'shared capture must persist a PNG')
          await page.waitForFunction(() => window.fixtureReady === true)
          const readyBytes = await page.screenshot({ fullPage: true, animations: 'disabled' })
          assert.deepEqual(fs.readFileSync(path.join(outDir, capture.screenshot)), readyBytes,
            `saved PNG must equal ready rendering: ${width} ${theme}`)
          process.stdout.write(`PASS ready PNG ${width} ${theme}\n`)
          // Timeout must happen before any screenshot, including injected bytes.
          await page.goto(`${origin}/fixture?mode=stuck&theme=${theme}`)
          let screenshots = 0
          const screenshot = page.screenshot.bind(page)
          page.screenshot = async (...args) => { screenshots++; return screenshot(...args) }
          const stuckEntry = { ...entry, pageKey: `stuck-${width}-${theme}` }
          await assert.rejects(vb.buildCapture({ page, response, entry: stuckEntry, expectedEmail: 'synthetic@example.invalid', outDir,
            screenshotKind: 'fullPage', consoleErrorCount: () => 0, q2b, baseOrigin: origin, readinessTimeout: 150 }),
          { code: 'readiness-timeout' })
          assert.equal(screenshots, 0)
          assert.equal(fs.existsSync(path.join(outDir, 'baseline', `${stuckEntry.pageKey}-${width}-${theme}.png`)), false)
        } finally { await ctx.close() }
      }
    }
    process.stdout.write('PASS late hydration and fail-closed timeout on all four cells\n')
  } finally {
    if (browser) await browser.close()
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
    if (!process.env.READINESS_OUT_DIR) fs.rmSync(outDir, { recursive: true, force: true })
  }
}
run().catch((err) => { process.stderr.write(`${err.stack}\n`); process.exitCode = 1 })
