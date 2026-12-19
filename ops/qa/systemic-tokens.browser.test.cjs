'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {inspectUsability} = require('./visual-pr-gate.cjs')

test('real RTL components consume shared tokens and usability gate catches 11px/43px regressions', {timeout: 90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({
    absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {createRoot} from 'react-dom/client';import Link from '@mui/material/Link';import IconButton from '@mui/material/IconButton';import {LearnerTheme} from './app/(learner)/_components/learner-theme';import {SiteBreadcrumbs} from './app/(learner)/_components/site-breadcrumbs';globalThis.__U2_PATHNAME='/learn/2/survey';createRoot(document.getElementById('root')).render(<LearnerTheme><SiteBreadcrumbs links={[{href:'/learn',label:'Courses'},{href:'/learn/2',label:'Course'}]}/><main className="site-content"><Link href="#existing">Link</Link><IconButton aria-label="Existing action" title="Existing action">+</IconButton><section className="site-card"><small className="site-image-credit">Photo credit</small><a className="site-button" href="#existing">Existing action</a></section><section className="site-stats"><article className="site-stat">Existing results</article></section><label className="site-consent"><input type="checkbox"/>Existing consent</label></main></LearnerTheme>);`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'browser', jsx: 'automatic', loader: {'.css': 'empty'},
    alias: {'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'), 'next/link': path.join(root, 'tests/next-navigation-mock.mjs')},
    define: {'process.env.NODE_ENV': '"test"'}, logLevel: 'silent',
  })
  const css = ['app/tokens.css', 'site/site.css', 'site/articles.css'].map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') {res.setHeader('Content-Type', 'text/javascript'); res.end(built.outputFiles[0].contents)}
    else if (/^\/courses\/masa-banishima\/fonts\/journey-(serif|sans)(-latin)?\.woff2$/.test(req.url)) res.end(fs.readFileSync(path.join(root, 'public', req.url)))
    else {res.setHeader('Content-Type', 'text/html'); res.end(`<html lang="he" dir="rtl"><style>${css}</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)}
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    const page = await browser.newPage({reducedMotion: 'reduce'})
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort())
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.locator('.site-button').waitFor()
    await page.evaluate(() => document.fonts.ready)
    for (const width of [320, 390, 768, 1280]) for (const theme of ['light', 'dark']) {
      await page.setViewportSize({width, height: 900})
      await page.evaluate(theme => {document.documentElement.removeAttribute('data-' + (theme === 'light' ? 'dark' : 'light')); document.documentElement.setAttribute('data-' + theme, '')}, theme)
      const state = await page.evaluate(inspectUsability)
      assert.deepEqual(state.tinyText, [], `${width} ${theme} tiny text`)
      assert.deepEqual(state.tapTargets, [], `${width} ${theme} tap targets`)
      assert.equal(state.overflow, false, `${width} ${theme} overflow`)
      if (process.env.SYSTEMIC_SHOTS && [390, 1280].includes(width)) {
        fs.mkdirSync(process.env.SYSTEMIC_SHOTS, {recursive: true})
        await page.screenshot({path: path.join(process.env.SYSTEMIC_SHOTS, `after-components-${width}-${theme}.png`), fullPage: true})
      }
      const radii = await page.locator('.site-card, .site-button, .site-stat').evaluateAll(elements => elements.map(el => getComputedStyle(el).borderRadius))
      assert.ok(radii.every(radius => ['8px', '16px', '24px'].includes(radius)), `${width} ${theme} radii`)
      if (theme === 'dark') assert.equal(await page.locator('.site-stat').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(22, 21, 58)')
    }
    await page.evaluate(() => {
      const text = document.createElement('span');text.id = 'tiny';text.textContent = 'Regression';text.style.fontSize = '11px';document.body.append(text)
      const button = document.createElement('button');button.id = 'small-target';button.textContent = '+';button.style.cssText = 'box-sizing:border-box;width:43px;height:44px;padding:0';document.body.append(button)
      const hidden = document.createElement('button');hidden.hidden = true;hidden.textContent = 'Hidden';document.body.append(hidden)
    })
    // Inline and footer anchors must be inspected even outside main and below the fold.
    await page.evaluate(() => {
      const footer = document.createElement('footer')
      footer.style.marginTop = '1200px'
      footer.innerHTML = '<a href="#existing" id="inline-target">Existing link</a><a href="#existing" id="footer-target" style="display:inline-flex;width:43px;height:44px">+</a>'
      document.body.append(footer)
    })
    const invalid = await page.evaluate(inspectUsability)
    assert.equal(invalid.tinyText.length, 1)
    assert.equal(invalid.tapTargets.length, 3)
    await page.evaluate(() => {document.querySelector('#tiny').style.fontSize = '12px';document.querySelector('#small-target').style.width = '44px';for (const el of document.querySelectorAll('#inline-target,#footer-target')) el.style.cssText = 'display:inline-flex;min-width:44px;min-height:44px'})
    const boundary = await page.evaluate(inspectUsability)
    assert.deepEqual(boundary.tinyText, [])
    assert.deepEqual(boundary.tapTargets, [])
  } finally {await browser.close(); await new Promise(resolve => server.close(resolve))}
})
