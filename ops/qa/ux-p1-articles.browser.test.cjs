'use strict'
// Real breadcrumb/back-link components with an inert pathname and no CMS menu.
// This is component evidence, not a deployed article-route or CMS availability check.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {createRequire} = require('node:module')
const root = path.resolve(__dirname, '../..')
const requireRepo = createRequire(path.join(root, 'package.json'))

test('article detail back-link survives a missing Articles menu at 390/1280 light/dark', {timeout: 60000}, async () => {
  const componentDir = path.join(root, 'app/(learner)/_components')
  const source = fs.readFileSync(path.join(componentDir, 'site-breadcrumbs.tsx'), 'utf8')
    .replace("import {usePathname} from 'next/navigation'", 'let fixturePath; const usePathname = () => fixturePath')
  const built = requireRepo('esbuild').buildSync({
    stdin: {contents: source + `\nimport React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
      export function html(pathname) {fixturePath = pathname; return renderToStaticMarkup(<SiteBreadcrumbs links={[]}/>)};`, resolveDir: componentDir, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic',
  })
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, id => {
    const loaded = requireRepo(id)
    // esbuild's ESM stdin wraps CJS default exports once more than Next does.
    return id.startsWith('@mui/material/') || id === 'next/link' ? loaded.default : loaded
  })
  const css = fs.readFileSync(path.join(root, 'app/tokens.css'), 'utf8').replace(/url\(\/courses\/masa-banishima\/fonts\/([^)]*)\)/g,
    (_, name) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(root, 'public/courses/masa-banishima/fonts', name)).toString('base64')})`)
  const title = 'כותרת המאמר המלאה 2026'
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    const url = new URL(req.url, 'http://localhost')
    const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'
    res.end(`<html lang="he" dir="rtl" data-${theme}><style>${css}body{margin:0;background:var(--night);color:var(--on-night)}h1{font-family:var(--font-heading);padding:16px}</style><body>${mod.exports.html(url.pathname)}<main><h1>${title}</h1></main></body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const origin = `http://127.0.0.1:${server.address().port}`
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: 900}, colorScheme: theme, serviceWorkers: 'block'})
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin && route.request().method() === 'GET' ? route.continue() : route.abort())
        const page = await context.newPage()
        assert.equal((await page.goto(`${origin}/articles/5008?theme=${theme}`)).status(), 200)
        await page.evaluate(() => document.fonts.ready)
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
        const back = page.locator('[data-site-breadcrumbs] a')
        assert.equal(await back.count(), 1)
        assert.equal(await back.getAttribute('href'), '/articles')
        assert.equal((await back.innerText()).trim(), 'מאמרים')
        assert.equal(await page.locator('h1').textContent(), title)
        const box = await back.boundingBox()
        assert.ok(box.width >= 44 && box.height >= 44)
        await page.keyboard.press('Tab')
        assert.equal(await back.evaluate(a => a === document.activeElement), true, 'keyboard reaches parent link')
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        if (process.env.P1_ARTICLES_SHOTS) {
          fs.mkdirSync(process.env.P1_ARTICLES_SHOTS, {recursive: true})
          const {bytes} = await require('./visual-baseline-masking.cjs').captureMaskedScreenshot(page, {fullPage: true})
          fs.writeFileSync(path.join(process.env.P1_ARTICLES_SHOTS, `article-back-${width}-${theme}.png`), bytes)
        }
        await back.click()
        await page.waitForURL('**/articles')
        assert.equal(await page.locator('[data-site-breadcrumbs]').count(), 0, 'Articles index has no parent breadcrumb')
      } finally {await context.close()}
    }
  } finally {await browser?.close(); await new Promise(resolve => server.close(resolve))}
})
