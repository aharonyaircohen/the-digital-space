'use strict'
// Real ContentPage, shared CSS and original photographs; CMS I/O uses seed records.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {createRequire} = require('node:module')
const qaRequire = createRequire('/srv/ops/qa/package.json')

for (const pagePath of ['/', '/systems']) test(`Systems photo at ${pagePath} stays full-bleed and stable at 390/1280 in light/dark`, {timeout: 90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const html = await (await import('../../tests/fixtures/systems-card-render.mjs')).default(pagePath, {legacyImage: true})
  const css = ['app/tokens.css', 'site/site.css', 'site/article-image.css'].map(p => fs.readFileSync(path.join(root, p), 'utf8')).join('\n')
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname
    if (pathname.startsWith('/images/') || pathname.startsWith('/courses/')) {
      const file = path.resolve(root, 'public', '.' + pathname)
      if (!file.startsWith(path.join(root, 'public') + '/') || !fs.existsSync(file)) {res.writeHead(404); res.end(); return}
      res.setHeader('Content-Type', file.endsWith('.woff2') ? 'font/woff2' : 'image/jpeg')
      fs.createReadStream(file).pipe(res); return
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="he" dir="rtl"><head><style>body{margin:0}${css}</style></head><body>${html}</body></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  let browser
  try {
    browser = await qaRequire('playwright').chromium.launch(qaRequire('./browser-launch.cjs').chromiumLaunchOptions())
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
      const page = await context.newPage()
      let release
      const gate = new Promise(resolve => {release = resolve})
      await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url())
        if (request.method() !== 'GET' || ![origin, 'https://images.unsplash.com'].includes(url.origin)) return route.abort()
        if (request.resourceType() === 'image') await gate
        return route.continue()
      })
      await page.addInitScript(t => document.addEventListener('DOMContentLoaded', () => document.documentElement.setAttribute('data-' + t, '')), theme)
      await page.goto(origin + pagePath, {waitUntil: 'domcontentloaded'})
      await page.evaluate(() => document.fonts.ready)
      const section = page.locator(pagePath === '/' ? '#explore' : '#guides'), cards = section.locator('.site-card')
      assert.equal(await cards.count(), pagePath === '/' ? 3 : 1)
      const measure = () => cards.evaluateAll(nodes => nodes.map(n => {
        const b = n.getBoundingClientRect(), f = n.querySelector('.site-card-photo').getBoundingClientRect()
        return {x:b.x,y:b.y+scrollY,width:b.width,height:b.height,frameWidth:f.width,frameHeight:f.height}
      }))
      const before = await measure()
      release()
      for (const image of await section.locator('img').all()) {
        await image.scrollIntoViewIfNeeded()
        await image.evaluate(i => i.decode())
      }
      assert.deepEqual(await measure(), before, 'image loading does not move cards or reserved frames')
      const image = section.locator('[data-domain="system"] img')
      assert.equal(await image.getAttribute('src'), '/images/systems/manual-ro-vortex-hero-v3.jpg')
      assert.equal(await image.getAttribute('class'), 'site-card-photo-real')
      const contract = await import('../../content/manual-system-media.ts')
      assert.equal(await image.getAttribute('alt'), contract.manualDemoPhoto.alt)
      assert.deepEqual(await image.evaluate(i => {
        const s = getComputedStyle(i)
        return {fit:s.objectFit,position:s.objectPosition,filter:s.filter,transform:s.transform,width:i.naturalWidth,height:i.naturalHeight}
      }), {fit:'cover',position:'50% 50%',filter:'none',transform:'none',width:1024,height:1024})
      const painted = await section.locator('[data-domain="system"]').evaluate(card => {
        const frame = card.querySelector('.site-card-photo')
        const img = frame.querySelector('img')
        const f = frame.getBoundingClientRect(), b = img.getBoundingClientRect()
        return {
          frame: {x:f.x,y:f.y,width:f.width,height:f.height},
          image: {x:b.x,y:b.y,width:b.width,height:b.height},
          overflow: getComputedStyle(frame).overflow,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight
        }
      })
      assert.deepEqual(painted.image, painted.frame, 'image bounds equal the reserved frame')
      assert.equal(painted.overflow, 'hidden', 'frame clips full-bleed cover')
      const scale = Math.max(painted.frame.width / painted.naturalWidth, painted.frame.height / painted.naturalHeight)
      assert.ok(painted.naturalWidth * scale >= painted.frame.width - 0.01, 'cover scale spans frame width')
      assert.ok(painted.naturalHeight * scale >= painted.frame.height - 0.01, 'cover scale spans frame height')
      await section.locator('[data-domain="system"]').hover()
      assert.equal(await image.evaluate(i => getComputedStyle(i).transform), 'none', 'hover preserves all equipment')
      for (const frame of before) {
        if (pagePath === '/systems' && width === 1280) {
          assert.ok(frame.frameHeight >= 360, 'single guide retains the existing desktop split-card frame')
          assert.ok(Math.abs(frame.frameWidth * 2 - (frame.width - 2)) < 1, 'photo fills half of the single guide card')
        } else assert.ok(Math.abs(frame.frameWidth / frame.frameHeight - (width === 390 ? 1.6 : 1.25)) < 0.01)
      }
      if (width === 1280) {
        assert.equal(new Set(before.map(b => b.y)).size, 1)
        assert.equal(new Set(before.map(b => b.height)).size, 1)
      } else assert.ok(before.every(b => Math.abs(b.width - before[0].width) < 1))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
      assert.equal(await page.locator('html').getAttribute('data-' + theme), '')
      if (process.env.SYSTEMS_CARD_SHOTS) {
        fs.mkdirSync(process.env.SYSTEMS_CARD_SHOTS, {recursive:true})
        await section.screenshot({path:path.join(process.env.SYSTEMS_CARD_SHOTS, `${pagePath === '/' ? 'home' : 'systems'}-card-${width}-${theme}.png`), animations:'disabled'})
      }
      await context.close()
    }
  } finally {if (browser) await browser.close(); await new Promise(resolve => server.close(resolve))}
})
