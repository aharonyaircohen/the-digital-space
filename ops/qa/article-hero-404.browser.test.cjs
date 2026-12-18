'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Loopback-only regression: a real HTTP 404 hero image finishes before React
// hydration and must use the existing brand fallback without losing the frame.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('a 404 article hero falls back after hydration at 390/1280 in light and dark', {timeout: 120000}, async () => {
  const root = path.resolve(__dirname, '..', '..')
  const esbuild = require('esbuild')
  const missing = '/missing-hero.png'
  const element = `React.createElement(ArticleImage,{src:${JSON.stringify(missing)},variant:'hero',alt:''})`
  const serverBuild = await esbuild.build({
    absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ArticleImage} from './site/article-image';export const html=renderToStaticMarkup(${element});`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', logLevel: 'silent',
  })
  const ssrModule = {exports: {}}
  new Function('module', 'exports', 'require', serverBuild.outputFiles[0].text)(ssrModule, ssrModule.exports, require)
  const heroMarkup = ssrModule.exports.html
  assert.match(heroMarkup, /<img[^>]+src="\/missing-hero\.png"/, 'SSR starts with the image')
  assert.doesNotMatch(heroMarkup, /<svg/, 'SSR has no fallback yet')

  const clientBuild = await esbuild.build({
    absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {hydrateRoot} from 'react-dom/client';import {ArticleImage} from './site/article-image';hydrateRoot(document.getElementById('root'),${element});window.__p0Hydrated=true;`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'browser', jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"'}, logLevel: 'silent',
  })
  const css = ['app/tokens.css', 'site/site.css', 'site/article-image.css'].map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
  const server = http.createServer((req, res) => {
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(css) }
    if (req.url === '/app.js') { res.setHeader('content-type', 'application/javascript'); return res.end(clientBuild.outputFiles[0].text) }
    if (req.url === missing) { res.writeHead(404, {'content-type': 'image/png'}); return res.end() }
    const font = /^\/courses\/masa-banishima\/fonts\/[a-z-]+\.woff2$/.exec(req.url)
    if (font) {
      try { res.setHeader('content-type', 'font/woff2'); return res.end(fs.readFileSync(path.join(root, 'public', req.url))) }
      catch { res.writeHead(404); return res.end() }
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body style="margin:0"><div id="root" class="site-content">${heroMarkup}</div><script>window.__p0BeforeHydration=document.getElementById('root').innerHTML</script><script src="/app.js"></script></body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const origin = `http://127.0.0.1:${server.address().port}`
    const shots = process.env.P0_HERO_SHOTS
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const label = `404 hero ${width} ${theme}`
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 1000}, colorScheme: theme, serviceWorkers: 'block'})
      try {
        const blocked = []
        await context.route('**/*', route => {
          const request = route.request()
          const url = new URL(request.url())
          if (url.origin !== origin || request.method() !== 'GET') { blocked.push(url.pathname); return route.abort() }
          return route.continue()
        })
        const page = await context.newPage()
        const imageStatuses = []
        page.on('response', response => { if (response.url().endsWith(missing)) imageStatuses.push(response.status()) })
        await page.goto(origin + '/')
        await page.waitForFunction(() => window.__p0Hydrated === true)
        const before = await page.evaluate(() => window.__p0BeforeHydration)
        assert.match(before, /<img[^>]+missing-hero\.png/, label + ' server image')
        assert.doesNotMatch(before, /<svg/, label + ' no fallback before hydration')
        await page.locator('.article-image-hero[data-image-state="error"]').waitFor({timeout: 10000})
        await page.evaluate(t => {
          document.documentElement.removeAttribute('data-' + (t === 'dark' ? 'light' : 'dark'))
          document.documentElement.setAttribute('data-' + t, '')
        }, theme)
        const state = await page.evaluate(() => {
          const frame = document.querySelector('.article-image-hero')
          const svg = frame.querySelector('svg')
          const box = frame.getBoundingClientRect()
          const svgBox = svg?.getBoundingClientRect()
          return {
            theme: document.documentElement.hasAttribute('data-light') ? 'light' : document.documentElement.hasAttribute('data-dark') ? 'dark' : 'none',
            rtl: document.documentElement.dir,
            overflow: document.documentElement.scrollWidth > innerWidth,
            hydrated: window.__p0Hydrated === true,
            images: frame.querySelectorAll('img').length,
            text: frame.textContent,
            state: frame.dataset.imageState,
            hidden: svg?.getAttribute('aria-hidden'),
            motif: Boolean(svg?.querySelector('path')),
            motifWidth: svgBox?.width,
            motifHeight: svgBox?.height,
            ratio: box.width / box.height,
            display: getComputedStyle(frame).display,
            clipping: getComputedStyle(frame).overflow,
            background: getComputedStyle(frame).backgroundColor,
          }
        })
        assert.deepEqual([...new Set(imageStatuses)], [404], label + ' real local 404')
        assert.deepEqual(blocked, [], label + ' no off-origin requests')
        assert.equal(state.hydrated, true, label + ' hydrated')
        assert.equal(state.state, 'error', label + ' error state')
        assert.equal(state.images, 0, label + ' broken image removed')
        assert.equal(state.text, '', label + ' no new copy')
        assert.equal(state.hidden, 'true', label + ' decorative motif')
        assert.equal(state.motif, true, label + ' brand motif')
        assert.equal(state.motifWidth, 48, label + ' motif width')
        assert.equal(state.motifHeight, 48, label + ' motif height')
        assert.ok(Math.abs(state.ratio - 16 / 9) < 0.02, label + ' 16:9 frame')
        assert.equal(state.display, 'flex', label + ' frame display')
        assert.equal(state.clipping, 'hidden', label + ' frame clipping')
        assert.notEqual(state.background, 'rgba(0, 0, 0, 0)', label + ' paper background')
        assert.equal(state.rtl, 'rtl', label + ' RTL')
        assert.equal(state.theme, theme, label + ' theme')
        assert.equal(state.overflow, false, label + ' no horizontal overflow')
        if (shots) {
          fs.mkdirSync(shots, {recursive: true})
          await page.screenshot({path: path.join(shots, `article-hero-404-${width}-${theme}.png`), fullPage: true})
        }
      } finally { await context.close() }
    }
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
