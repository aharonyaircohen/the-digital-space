'use strict'
// Real ContentPage with read-only CMS fixtures; all network stays local.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('home articles render hero and repeated fallback thumbnails in RTL at 390/768/1280, light/dark', {timeout: 90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ContentPage} from './site/renderer';export async function html(){return renderToStaticMarkup(await ContentPage({path:'/'}))}`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
    plugins: [{name: 'read-only-home-fixtures', setup(b) {
      b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: `
        export const loadSitePage=async()=>({sections:[{id:'articles',type:'cards',anchor:'latest-articles',title:'Articles',note:'source:articles'}]});
        export const loadCatalogEntries=async()=>[];
        export const loadLatestArticles=async()=>[
          {sourceId:1,title:'Hero article',topic:'מים',hero:{url:'/hero.svg',mimeType:'image/svg+xml'}},
          {sourceId:2,title:'Fallback article',topic:'מים',hero:null},
          {sourceId:3,title:'כותרת מאמר ארוכה בעברית '+ 'מילים מלאות 2026 '.repeat(12),topic:'מים',hero:12}
        ];`, loader: 'js'}))
      b.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null', loader: 'js'}))
    }}]})
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  const html = await mod.exports.html()
  const css = ['app/tokens.css', 'site/site.css', 'site/article-image.css'].map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
    .replace(/url\(\/courses\/masa-banishima\/fonts\/([^)]*)\)/g, (_, name) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(root, 'public/courses/masa-banishima/fonts', name)).toString('base64')})`)
  const server = http.createServer((req, res) => {
    if (req.url === '/hero.svg') {res.setHeader('Content-Type', 'image/svg+xml'); res.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#648c99"/></svg>'); return}
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><style>${css}</style><body>${html}</body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page = await browser.newPage({reducedMotion: 'reduce', serviceWorkers: 'block'})
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', r => {
      if (new URL(r.request().url()).hostname === 'images.unsplash.com') return r.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#7e9c85"/></svg>'})
      return new URL(r.request().url()).origin === origin && r.request().method() === 'GET' ? r.continue() : r.abort()
    })
    for (const width of [390, 768, 1280]) for (const theme of ['light', 'dark']) {
      await page.setViewportSize({width, height: 900})
      await page.goto(origin)
      await page.evaluate(t => document.documentElement.setAttribute('data-' + t, ''), theme)
      await page.evaluate(() => document.fonts.ready)
      const cards = page.locator('#latest-articles .site-article-card')
      assert.equal(await cards.count(), 3)
      assert.equal(await cards.nth(0).locator('img').getAttribute('src'), '/hero.svg')
      assert.match(await cards.nth(1).locator('img').getAttribute('src'), /images\.unsplash\.com/)
      assert.equal(await cards.nth(1).locator('img').getAttribute('src'), await cards.nth(2).locator('img').getAttribute('src'))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      for (const card of await cards.all()) {
        const image = card.locator('img')
        await image.scrollIntoViewIfNeeded()
        await image.evaluate(i => i.decode())
        assert.equal(await image.getAttribute('alt'), '')
        assert.equal(await image.evaluate(i => getComputedStyle(i).objectFit), 'cover')
        const frame = await card.locator('.article-image-compact').evaluate(el => {
          const box = el.getBoundingClientRect(), style = getComputedStyle(el)
          return {width: box.width, height: box.height, display: style.display, overflow: style.overflow}
        })
        assert.deepEqual(frame, {width: 96, height: 72, display: 'flex', overflow: 'hidden'})
        const box = await image.boundingBox(), title = await card.locator('h3').boundingBox()
        assert.ok(Math.abs(box.width / box.height - 4 / 3) < 0.02)
        assert.ok(box.width <= 100 && box.width >= 80)
        if (width === 768) assert.ok(box.y + box.height <= title.y, 'tablet thumbnail sits above title')
        else assert.ok(box.x >= title.x + title.width, 'thumbnail sits to the right of title in RTL')
        assert.ok(title.width > 80)
        const action = card.locator('a')
        assert.ok(await action.getAttribute('href'))
        const headline = await card.locator('h3').textContent()
        assert.equal((await action.innerText()).replace('↗', '').trim(), 'לקריאה')
        assert.equal(await action.getAttribute('aria-label'), 'לקריאה: ' + headline)
        const target = await action.boundingBox()
        assert.ok(target.height >= 44 && target.width >= 44, '44px article action')
        assert.equal(await card.locator('p').evaluate(p => getComputedStyle(p).marginBottom), '8px')
        const headlineBox = await card.locator('h3').evaluate(h => ({scrollHeight: h.scrollHeight, height: h.clientHeight, scrollWidth: h.scrollWidth, width: h.clientWidth, overflow: getComputedStyle(h).overflow, clamp: getComputedStyle(h).webkitLineClamp}))
        assert.ok(headlineBox.scrollWidth <= headlineBox.width && headlineBox.overflow === 'visible' && headlineBox.clamp === 'none', 'full headline wraps without clipping: ' + JSON.stringify(headlineBox))
        await action.focus()
        assert.equal(await action.evaluate(a => a === document.activeElement), true)

      }
      if (process.env.HOME_THUMB_SHOTS) {
        fs.mkdirSync(process.env.HOME_THUMB_SHOTS, {recursive: true})
        await page.screenshot({path: path.join(process.env.HOME_THUMB_SHOTS, `home-thumbnails-${width}-${theme}.png`), fullPage: true})
      }
      // A homepage with only one published article keeps the same compact layout.
      await cards.evaluateAll(nodes => nodes.slice(1).forEach(n => n.remove()))
      const singleImage = await cards.first().locator('img').boundingBox()
      assert.ok(Math.abs(singleImage.width / singleImage.height - 4 / 3) < 0.02)
      assert.ok(singleImage.width <= 100 && singleImage.height < 80)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)

    }
  } finally {await browser?.close(); await new Promise(resolve => server.close(resolve))}
})
