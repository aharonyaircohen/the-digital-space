'use strict'
// Real sanitized content + production CSS. No database or authenticated requests.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('all 29 articles stay within the page; four-column tables fit and complex tables scroll locally', {timeout: 120000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const {articleSource} = await import('../../site/articles-source.ts')
  const {articleHTML} = await import('../../site/articles.ts')
  const posts = articleSource()
  assert.equal(posts.length, 29)
  const css = ['app/tokens.css', 'site/site.css', 'site/articles.css'].map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
  const sha = 'a' + '1'.repeat(39)
  const built = await require('esbuild').build({absWorkingDir:root, stdin:{contents:"import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {BuildShaMeta} from './app/build-sha-meta';export const marker=renderToStaticMarkup(<BuildShaMeta />)", resolveDir:root, loader:'tsx'}, bundle:true, write:false, platform:'node', format:'cjs', jsx:'automatic', define:{'process.env.NEXT_PUBLIC_BUILD_SHA':JSON.stringify(sha)}, logLevel:'silent'})
  const mod = {exports:{}}
  new Function('module','exports','require',built.outputFiles[0].text)(mod, mod.exports, require)
  const server = http.createServer((req, res) => {
    const font = /^\/courses\/masa-banishima\/fonts\/(journey-(?:serif|sans)(?:-latin)?\.woff2)$/.exec(req.url)
    if (font) {
      res.setHeader('Content-Type','font/woff2')
      res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima/fonts',font[1])))
      return
    }
    const post = posts.find(p => '/articles/' + p.post.wordpress_id === req.url)
    if (!post) {res.writeHead(404);res.end();return}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><head>${mod.exports.marker}<style>${css}</style></head><body style="margin:0"><div class="site-content"><main class="site-wrap article-main"><article><h1 id="article-title">${post.title}</h1><div class="article-body">${articleHTML(post.html)}</div></article></main></div></body></html>`)
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  let tableCount = 0
  try {
    const page = await browser.newPage({reducedMotion:'reduce'})
    await page.route('**/*',r => new URL(r.request().url()).hostname === '127.0.0.1' ? r.continue() : r.abort())
    for (const post of posts) {
      await page.goto(`http://127.0.0.1:${server.address().port}/articles/${post.post.wordpress_id}`)
      await page.evaluate(() => document.fonts.ready)
      assert.equal(await page.locator('meta[name="build-sha"]').getAttribute('content'),sha)
      assert.equal(await page.locator('h1').count(),1)
      const ranks=await page.locator('.article-body :is(h1,h2,h3,h4,h5,h6)').evaluateAll(nodes=>nodes.map(n=>Number(n.tagName.slice(1))))
      let previous=1
      for(const rank of ranks){assert.ok(rank>=2&&rank<=previous+1,'ordered article outline '+post.post.wordpress_id);previous=rank}
      const count = await page.locator('table').count()
      tableCount += count
      for (const width of [320,390,1280]) for (const theme of ['light','dark']) {
        await page.setViewportSize({width,height:900})
        await page.evaluate(theme => {document.documentElement.removeAttribute('data-' + (theme === 'light' ? 'dark' : 'light'));document.documentElement.setAttribute('data-' + theme, '')},theme)
        const state = await page.evaluate(() => ({
          width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
          body: document.querySelector('.article-body').getBoundingClientRect().width,
          bodyScroll: document.querySelector('.article-body').scrollWidth,
          tables: [...document.querySelectorAll('table')].map(t => ({
            fit: t.classList.contains('article-table-fit'), parent: t.parentElement.className, client: t.parentElement.clientWidth, scroll: t.parentElement.scrollWidth,
            width: t.getBoundingClientRect().width,
            cells: [...t.querySelectorAll('tbody td,tbody th')].map(c => ({width:c.getBoundingClientRect().width, wrap:getComputedStyle(c).overflowWrap})),
          })),
        }))
        const label = `${post.post.wordpress_id} ${width} ${theme}`
        assert.ok(state.scroll <= state.width, 'page overflow ' + label)
        assert.ok(state.bodyScroll <= Math.ceil(state.body), 'reading column overflow ' + label)
        for (const t of state.tables) {
          assert.equal(t.parent,'article-table-scroll',label)
          assert.ok(t.client <= state.body + 1,label)
          if (t.fit) {
            assert.ok(t.scroll <= t.client, 'four-column fit ' + label)
            assert.ok(t.cells.every(c => c.width >= (width <= 600 ? t.client - 2 : 143) && c.wrap === 'anywhere'), 'readable responsive cells ' + label)
          } else assert.ok(t.cells.every(c => c.width >= 143 && c.wrap === 'normal'), 'readable complex cells ' + label)
          if (t.width > t.client + 1) assert.ok(t.scroll > t.client,'local overflow ' + label)
        }
        if (count && process.env.ARTICLE_TABLE_SHOTS && [390,1280].includes(width)) {
          fs.mkdirSync(process.env.ARTICLE_TABLE_SHOTS,{recursive:true})
          await page.screenshot({path:path.join(process.env.ARTICLE_TABLE_SHOTS,`after-${post.post.wordpress_id}-${width}-${theme}.png`),fullPage:true})
        }
      }
    }
    assert.ok(tableCount > 0)
    await page.setViewportSize({width:320,height:900})
    await page.goto(`http://127.0.0.1:${server.address().port}/articles/5007`)
    const scroll = page.locator('.article-table-scroll').first()
    await scroll.focus()
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(() => Math.abs(document.querySelector('.article-table-scroll').scrollLeft) > 0)
    assert.equal(await page.evaluate(() => scrollX),0)
    console.log(`PASS 29 articles × 3 widths × 2 themes; ${tableCount} tables; responsive fit; build meta`)
    await page.close()
  } finally {await browser.close();await new Promise(resolve => server.close(resolve))}
})
