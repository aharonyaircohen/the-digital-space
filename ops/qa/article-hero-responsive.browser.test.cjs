'use strict'
// Real listing/body components and production CSS, populated read-only CMS fixture.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('uploaded article hero and 11-row RTL table fit desktop/mobile in both themes', {timeout: 90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const headers = ['שם וכוח', 'תיאור מלא', 'דפוס התנהגות', 'מידע נוסף']
  const row = '<td>תוכן בעברית עם מילים ארוכות לקריאה מלאה</td>'
  const table = `<table dir="rtl"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${Array.from({length: 11}, (_, i) => `<tr><td>${i + 1}</td>${row.repeat(2)}<td>https://example.test/${'x'.repeat(120)}</td></tr>`).join('')}</tbody></table>`
  const article = {id: 30, sourceId: 5008, title: 'Article (ACA)', topic: 'תודעה', publishedAt: '2026-12-18', updatedAt: '2026-12-18', body: table, hero: {id: 43, url: '/hero.svg', width: 1280, height: 720, mimeType: 'image/svg+xml'}}
  const built = await require('esbuild').build({
    absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToReadableStream} from 'react-dom/server';import {ArticleList,ArticleBody,ArticleFrame} from './site/article-pages';export const render=async articles=>{globalThis.__HERO_FIXTURE=articles;const detail=await ArticleFrame({children:await ArticleBody({article:articles[0]})});const list=await ArticleList({});let out=[];for(const c of [detail,list]){const s=await renderToReadableStream(c);await s.allReady;out.push(await new Response(s).text())}return out};`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
    plugins: [{name: 'read-only-cms', setup(b) {
      b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: 'export const sitePayload=async()=>({find:async q=>({docs:q.collection==="site-articles"?globalThis.__HERO_FIXTURE:[]})});', loader: 'js'}))
    }}],
  })
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  const [detail, list] = await mod.exports.render([article, {...article, id: 31, sourceId: 5009, title: 'Fallback', hero: null}])
  const css = ['app/tokens.css', 'site/site.css', 'site/article-image.css', 'site/articles.css'].map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
  const server = http.createServer((req, res) => {
    if (req.url === '/hero.svg') {
      res.setHeader('content-type', 'image/svg+xml')
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#16789a"/><rect x="10" y="10" width="1260" height="700" fill="none" stroke="white" stroke-width="10"/></svg>')
      return
    }
    const font = /^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if (font) {res.setHeader('content-type', 'font/woff2');res.end(fs.readFileSync(path.join(root, 'public/courses/masa-banishima', font[1])));return}
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><head><title>QA</title><style>${css}</style></head><body style="margin:0">${req.url === '/articles' ? list : detail}</body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const origin = `http://127.0.0.1:${server.address().port}`
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: 1000}, colorScheme: theme, serviceWorkers: 'block'})
      try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin && route.request().method() === 'GET' ? route.continue() : route.abort())
        const page = await context.newPage()
        for (const kind of ['article', 'card']) {
          await page.goto(origin + (kind === 'card' ? '/articles' : '/articles/5008'))
          await page.evaluate(t => {document.documentElement.setAttribute('data-' + t, '');return document.fonts.ready}, theme)
          const label = `${kind} ${width} ${theme}`
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, label)
          if (kind === 'card') {
            const image = page.locator('a[href="/articles/5008"] img')
            await image.scrollIntoViewIfNeeded()
            await image.evaluate(img => img.decode())
            const metrics = await image.evaluate(img => ({src: img.getAttribute('src'), width: img.width, height: img.height, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, filter: getComputedStyle(img).filter, fit: getComputedStyle(img).objectFit}))
            assert.equal(metrics.src, '/hero.svg', label)
            assert.equal(metrics.naturalWidth / metrics.naturalHeight, 16 / 9, label)
            assert.ok(Math.abs(metrics.width / metrics.height - 16 / 9) < .02, label)
            assert.equal(metrics.fit, 'contain', label)
            assert.equal(metrics.filter, 'none', label)
            const fallback = page.locator('a[href="/articles/5009"] img')
            assert.match(await fallback.getAttribute('src'), /^https:\/\/images\.unsplash\.com\//, label)
            const fallbackBox = await fallback.locator('..').boundingBox()
            assert.ok(Math.abs(fallbackBox.width / fallbackBox.height - 1.6) < .01, label)
          } else {
            const hero = page.locator('.article-image-hero')
            await hero.locator('img').evaluate(img => img.decode())
            const frame = await hero.evaluate(el => {
              const box = el.getBoundingClientRect(), style = getComputedStyle(el)
              return {ratio: box.width / box.height, display: style.display, overflow: style.overflow, fit: getComputedStyle(el.querySelector('img')).objectFit}
            })
            assert.ok(Math.abs(frame.ratio - 16 / 9) < .02, label)
            assert.equal(frame.display, 'flex', label)
            assert.equal(frame.overflow, 'hidden', label)
            assert.equal(frame.fit, 'contain', label)
            const metrics = await page.locator('.article-table-scroll').evaluate(el => ({scroll: el.scrollWidth, client: el.clientWidth, direction: getComputedStyle(el.querySelector('table')).direction, rows: el.querySelectorAll('tr').length, cells: [...el.querySelectorAll('tbody td')].map(c => ({width: c.getBoundingClientRect().width, scroll: c.scrollWidth, client: c.clientWidth, font: parseFloat(getComputedStyle(c).fontSize), label: c.dataset.label, before: getComputedStyle(c, '::before').content, text: c.textContent, display: getComputedStyle(c).display}))}))
            assert.ok(metrics.scroll <= metrics.client, label)
            assert.equal(metrics.direction, 'rtl', label)
            assert.equal(metrics.rows, 12, label)
            assert.equal(metrics.cells.length, 44, label)
            for (const [i, cell] of metrics.cells.entries()) {
              assert.ok(cell.scroll <= cell.client, 'cell overflow ' + label)
              assert.ok(cell.font >= 16, 'readable type ' + label)
              assert.equal(cell.label, headers[i % 4], label)
              assert.ok(cell.text.length > 0, label)
              if (width === 390) {
                assert.equal(cell.display, 'block', label)
                assert.ok(cell.width >= metrics.client - 1, 'full-width cells ' + label)
                assert.ok(cell.before.includes(headers[i % 4]), label)
              }
            }
            assert.equal(await page.getByRole('table').count(), 1, label)
            assert.equal(await page.getByRole('columnheader').count(), 4, 'headers remain accessible ' + label)
            assert.equal(await page.getByRole('cell').count(), 44, label)
          }
          if (process.env.ARTICLE_HERO_SHOTS) {
            fs.mkdirSync(process.env.ARTICLE_HERO_SHOTS, {recursive: true})
            await page.screenshot({path: path.join(process.env.ARTICLE_HERO_SHOTS, `${kind}-${width}-${theme}.png`), fullPage: true})
          }
        }
      } finally {await context.close()}
    }
  } finally {await browser?.close();await new Promise(resolve => server.close(resolve))}
})
