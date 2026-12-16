'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const {permittedCaptureRequest, waitForHeaderReady, waitForCaptureReady} = require('./capture-readiness.cjs')
const {snapshot} = require('./site-shell.cjs')

test('capture network guard permits existing photos, denies external scripts and every write', () => {
  const origin = 'https://course-hub-private-preview.onrender.com'
  const req = (url, method = 'GET', type = 'image') => ({url: () => url, method: () => method, resourceType: () => type})
  assert.ok(permittedCaptureRequest(req(origin + '/'), origin))
  assert.ok(permittedCaptureRequest(req('https://images.unsplash.com/photo-existing'), origin))
  for (const request of [req(origin + '/', 'POST'), req('https://images.unsplash.com/photo-existing', 'POST'), req('https://images.unsplash.com/script.js', 'GET', 'script'), req('https://other.invalid/photo.jpg'), req(origin + '/learn/17530')]) assert.equal(permittedCaptureRequest(request, origin), false)
})

test('header snapshots wait for delayed real fonts; captures load lazy images and reject broken ones', {timeout:30000}, async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="green"/></svg>'
  const server = http.createServer((req, res) => {
    if (req.url === '/font.woff2') return setTimeout(() => {res.setHeader('content-type', 'font/woff2');res.end(fs.readFileSync(path.resolve(__dirname, '../../public/courses/masa-banishima/fonts/journey-serif.woff2')))}, 600)
    if (req.url === '/image.svg') return setTimeout(() => {res.setHeader('content-type', 'image/svg+xml');res.end(svg)}, 150)
    if (req.url === '/broken.svg') {res.writeHead(404);return res.end()}
    res.setHeader('content-type', 'text/html')
    res.end('<html dir="rtl"><style>@font-face{font-family:Late;src:url(/font.woff2)}#learner-brand{font:32px Late;display:inline-flex}body{margin:0}</style><header data-site-header><div data-site-header-container><a id="learner-brand" href="/"><img src="/image.svg">המרחב הדיגיטלי</a></div></header><nav data-site-breadcrumbs><span aria-current="page">Home</span></nav><main style="height:2400px"></main><img id="lazy" loading="lazy" src="/image.svg"><footer data-site-footer></footer></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    const page = await browser.newPage({viewport: {width:390,height:600}})
    await page.goto('http://127.0.0.1:' + server.address().port, {waitUntil:'domcontentloaded'})
    assert.equal(await page.evaluate(() => document.fonts.status), 'loading')
    const state = await snapshot(page)
    assert.equal(await page.evaluate(() => document.fonts.status), 'loaded')
    await waitForHeaderReady(page)
    assert.equal(state.logoX, (await snapshot(page)).logoX)
    const images = await waitForCaptureReady(page)
    assert.equal(images.length, 2)
    assert.ok(images.every(image => image.naturalWidth > 0))
    assert.equal(await page.evaluate(() => scrollY), 0)
    await page.locator('#lazy').evaluate(n => {n.src = '/broken.svg'})
    await assert.rejects(waitForCaptureReady(page), /decode|EncodingError|image|source/u)
  } finally {await browser.close();await new Promise(resolve => server.close(resolve))}
})
