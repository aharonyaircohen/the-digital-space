'use strict'
// Actual ArticleBody + ArticleContinuation + ArticleCards, read-only CMS fixture.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

const AXE_PATH = process.env.AXE_PATH || require.resolve('axe-core/axe.min.js')

test('article continuation links back to the topic and shows at most two other published articles', {timeout: 120000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const fixtureSource = `
    const updatedAt='2026-12-16T10:20:30.000Z'
    const fixtures=[
      {id:1,sourceId:1001,title:'שקט פנימי',topic:'תודעה',publishedAt:'2026-06-01T00:00:00.000Z',body:'<p>current</p>',updatedAt},
      {id:2,sourceId:1002,title:'תודעה עמוקה',topic:'תודעה',publishedAt:'2026-05-01T00:00:00.000Z',body:'<p>other</p>',updatedAt},
      {id:3,sourceId:1003,title:'שקט נוסף',topic:'תודעה',publishedAt:'2026-04-01T00:00:00.000Z',body:'<p>other</p>',updatedAt},
      {id:4,sourceId:1004,title:'ישן מאוד',topic:'תודעה',publishedAt:'2026-01-01T00:00:00.000Z',body:'<p>old</p>',updatedAt},
      {id:5,sourceId:1005,title:'מים',topic:'מים',publishedAt:'2026-03-01T00:00:00.000Z',body:'<p>water</p>',updatedAt},
      {id:6,sourceId:1006,title:'לבד',topic:'בריאות',publishedAt:'2026-02-01T00:00:00.000Z',body:'<p>alone</p>',updatedAt},
    ]
    const payload={find:async q=>{
      if(q.collection==='site-article-media')return {docs:[]}
      if(q.overrideAccess!==false||q.draft!==false)throw new Error('published-only access required')
      const topic=q.where&&q.where.topic&&q.where.topic.equals
      const sourceId=q.where&&q.where.sourceId&&q.where.sourceId.equals
      const docs=fixtures.filter(a=>(!topic||a.topic===topic)&&(!sourceId||a.sourceId===sourceId)).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)||b.sourceId-a.sourceId)
      return {docs:q.limit?docs.slice(0,q.limit):docs}
    }}
    globalThis.__QA_PAYLOAD__=payload
    export const render=async id=>{
      const stream=await renderToReadableStream(await Page({params:Promise.resolve({id:String(id)})}))
      await stream.allReady
      return new Response(stream).text()
    }
  `
  const built = await require('esbuild').build({
    absWorkingDir: root,
    stdin: {
      contents: `import React from 'react';import {renderToReadableStream} from 'react-dom/server';import Page from './app/(learner)/articles/[id]/page';${fixtureSource}`,
      resolveDir: root, loader: 'tsx',
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
    plugins: [{name: 'read-only-cms', setup(b) {
      b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: 'export const sitePayload=async()=>globalThis.__QA_PAYLOAD__;export const loadSitePage=async()=>null;', loader: 'js'}))
    }}],
  })
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  const pages = new Map()
  for (const id of [1001, 1004, 1006]) pages.set('/articles/' + id, await mod.exports.render(id))
  const css = ['app/tokens.css', 'site/site.css', 'site/articles.css', 'site/article-continuation.css']
    .map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
  const server = http.createServer((req, res) => {
    const font = /^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if (font) {
      res.setHeader('Content-Type', 'font/woff2')
      res.end(fs.readFileSync(path.join(root, 'public/courses/masa-banishima', font[1])))
      return
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><head><title>מאמרים</title><style>${css}</style></head><body>${pages.get(req.url) || '<main>Index</main>'}</body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page = await browser.newPage({reducedMotion: 'reduce', serviceWorkers: 'block'})
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.route('**/*', r => new URL(r.request().url()).origin === origin && r.request().method() === 'GET' ? r.continue() : r.abort())

    for (const [id, expected] of [[1001, [1002, 1003]], [1004, [1001, 1002]], [1006, []]]) {
      await page.goto(origin + '/articles/' + id)
      await page.waitForFunction(() => document.querySelector('.article-body'))
      const back = page.getByRole('link', {name: 'חזרה לנושא', exact: true})
      assert.equal(await back.count(), 1)
      const topic = id === 1006 ? 'בריאות' : 'תודעה'
      assert.equal(await back.getAttribute('href'), '/articles?topic=' + encodeURIComponent(topic))
      assert.equal(await back.evaluate(e => e.parentElement.className), 'article-topics')
      assert.equal(await page.locator('main > article + section.article-continuation').count(),1)
      const section = page.locator('section.article-continuation[aria-label="מאמרים נוספים"]')
      assert.equal(await section.count(), 1)
      assert.equal(await page.getByRole('navigation', {name: 'חזרה לנושא'}).count(), 1)
      const cards = section.locator('.article-list > li')
      assert.equal(await cards.count(), expected.length, 'at most two and never the current article')
      assert.deepEqual(await cards.locator('a').evaluateAll(links => links.map(a => Number(new URL(a.href).pathname.split('/').pop()))), expected)
      assert.equal(await section.locator('.article-continuation-label').count(), expected.length ? 1 : 0)
      if (expected.length) assert.equal(await section.locator('.article-continuation-label').textContent(), 'מאמרים נוספים')
      for (const card of await cards.all()) {
        assert.equal((await card.locator('a > span').textContent()).trim(), topic)
        assert.notEqual(await card.locator('a').getAttribute('href'), '/articles/' + id)
      }

      for (const width of [320, 390, 1280]) for (const theme of ['light', 'dark']) {
        await page.setViewportSize({width, height: 900})
        await page.evaluate(t => {
          document.documentElement.removeAttribute('data-' + (t === 'light' ? 'dark' : 'light'))
          document.documentElement.setAttribute('data-' + t, '')
          return document.fonts.ready
        }, theme)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${id} ${width} ${theme}`)
        await page.locator('a[rel=author]').focus()
        for (let step = 0; step < 8 && !(await back.evaluate(e => e === document.activeElement)); step++) await page.keyboard.press('Tab')
        assert.equal(await back.evaluate(e => e === document.activeElement), true)
        assert.equal(await back.evaluate(e => e.matches(':focus-visible')), true)
        const box = await back.boundingBox()
        assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= width)
        await page.addScriptTag({path: AXE_PATH})
        const violations = await page.evaluate(async () => (await window.axe.run(document)).violations
          .filter(v => ['serious', 'critical'].includes(v.impact))
          .map(v => ({id: v.id, impact: v.impact, targets: v.nodes.map(n => n.target)})))
        assert.deepEqual(violations, [], `axe ${id} ${width} ${theme}`)
        for (const card of await cards.all()) {
          await page.keyboard.press('Tab')
          assert.equal(await card.locator('a').evaluate(e=>e===document.activeElement&&e.matches(':focus-visible')),true)
        }
        if (process.env.UX3W_SHOTS && width !== 320 && id === 1001) {
          fs.mkdirSync(process.env.UX3W_SHOTS, {recursive: true})
          await page.screenshot({path: path.join(process.env.UX3W_SHOTS, `article-related-${width}-${theme}.png`), fullPage: true})
        }
      }
    }

    await page.goto(origin + '/articles/1001')
    await page.locator('.article-continuation .article-list a').first().focus()
    await Promise.all([page.waitForURL(url=>url.pathname==='/articles/1002'),page.keyboard.press('Enter')])
    await page.goto(origin + '/articles/1001')
    await page.getByRole('link', {name: 'חזרה לנושא', exact: true}).click()
    assert.equal(new URL(page.url()).pathname, '/articles')
    assert.equal(new URL(page.url()).searchParams.get('topic'), 'תודעה')
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
  }
})
