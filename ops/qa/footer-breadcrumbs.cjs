'use strict'
// Loopback-only UI regression. Never submits forms or opens social/contact destinations.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require('/srv/ops/qa/node_modules/playwright')
const {chromiumLaunchOptions} = require('/srv/ops/qa/browser-launch.cjs')
const base = process.env.BASE_URL
const out = process.env.OUT_DIR
assert.ok(base && new URL(base).hostname === '127.0.0.1' && new URL(base).protocol === 'http:')
assert.ok(out && path.isAbsolute(out))
const safety = 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי'
const baseRoutes = ['/', '/courses', '/articles', '/login', '/courses/masa-banishima']
async function run() {
  fs.mkdirSync(out, {recursive: true})
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = []
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
      await context.addCookies([{name: 'tdspace-theme', value: theme, url: base}])
      await context.route('**/*', route => {
        const request = route.request()
        return new URL(request.url()).origin === base && ['GET', 'HEAD'].includes(request.method()) ? route.continue() : route.abort()
      })
      const page = await context.newPage()
      const routes = [...baseRoutes]
      try {
        for (const route of routes) {
          const response = await page.goto(base + route, {waitUntil: 'networkidle', timeout: 90000})
          assert.equal(response.status(), 200, route)
          if (route === '/articles') {
            const article = await page.locator('main a[href^="/articles/"]').first().getAttribute('href')
            assert.match(article, /^\/articles\/\d+$/)
            routes.push(article)
          }
          await page.locator('main h1').first().waitFor()
          await page.waitForFunction(theme => document.documentElement.hasAttribute('data-' + theme), theme)
          await page.evaluate(() => document.fonts.ready)
          assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
          const footer = page.locator('[data-site-footer]')
          assert.equal(await footer.count(), 1)
          assert.ok(!(await footer.innerText()).includes(safety))
          const social = footer.locator('.brand-social a')
          assert.equal(await social.count(), 4)
          for (const link of await footer.locator('a').all()) {
            const rect = await link.boundingBox()
            assert.ok(rect.height >= 44 && rect.width >= 44, '44px footer target')
            await link.focus()
            assert.ok(await link.evaluate(node => node === document.activeElement))
          }
          await page.evaluate(() => scrollTo(0, 0))
          const deep = route.split('/').filter(Boolean).length > 1
          const crumbs = page.locator('[data-site-breadcrumbs]')
          assert.equal(await crumbs.count(), deep ? 1 : 0, route + ' breadcrumb policy')
          if (deep) {
            assert.equal(await crumbs.locator('a').count(), 1)
            assert.equal(await crumbs.locator('a').getAttribute('href'), route.startsWith('/courses/') ? '/courses' : '/articles')
            assert.ok(await crumbs.evaluate(node => node.scrollWidth <= node.clientWidth), 'back link fits')
          }
          if (route === '/courses/masa-banishima') {
            const notice = page.locator('.footer small')
            assert.ok((await notice.innerText()).includes(safety), 'visible course disclaimer')
            await notice.scrollIntoViewIfNeeded()
            assert.ok(await notice.isVisible())
          }
          const geometry = await footer.evaluate(node => {
            const row = node.querySelector('[data-site-footer-row]')
            const boxes = [...row.children].map(child => {
              const r = child.getBoundingClientRect()
              return {x: r.x, y: r.y, width: r.width, height: r.height, center: r.y + r.height / 2}
            })
            return {boxes, overflow: document.documentElement.scrollWidth > innerWidth, direction: getComputedStyle(row).direction}
          })
          assert.equal(geometry.overflow, false, route + ' page overflow')
          assert.equal(geometry.direction, 'rtl')
          const [brand, contact, icons] = geometry.boxes
          if (width === 1280) {
            assert.ok(Math.max(...geometry.boxes.map(b => b.center)) - Math.min(...geometry.boxes.map(b => b.center)) <= 1, 'single aligned desktop row')
            assert.ok(brand.x > contact.x && contact.x > icons.x, 'RTL brand/contact/social order')
          } else {
            assert.ok(brand.y + brand.height <= contact.y && contact.y + contact.height <= icons.y, 'clean mobile stack')
            for (const box of geometry.boxes) assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1, 'centered mobile group')
          }
          const name = (route === '/' ? 'home' : route.slice(1).replaceAll('/', '-')) + '-' + width + '-' + theme
          await page.evaluate(() => scrollTo(0, 0))
          await page.screenshot({path: path.join(out, name + '-top.png')})
          await footer.scrollIntoViewIfNeeded()
          await page.screenshot({path: path.join(out, name + '-bottom.png')})
          results.push({route, width, theme, geometry, breadcrumbs: deep ? 1 : 0, status: 'PASS'})
        }
      } finally {await context.close()}
    }
    console.log('PASS footer/breadcrumbs: ' + results.length + ' route/viewport/theme combinations')
  } finally {
    fs.writeFileSync(path.join(out, 'footer-breadcrumbs.json'), JSON.stringify(results, null, 2))
    await browser.close()
  }
}
run().catch(error => {console.error(error); process.exitCode = 1})
