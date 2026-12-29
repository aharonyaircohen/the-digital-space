'use strict'
// Read-only acceptance for the six approved public pages. No form submissions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')

const routes = ['/', '/about', '/water', '/systems', '/courses', '/courses/masa-banishima']
function expectedCopy(root) {
  const text = fs.readFileSync(path.join(root, 'tests/fixtures/approved-site-copy-cleanup.md'), 'utf8')
  const section = number => text.split('## ' + number + '. ')[1].split('\n## ')[0]
  const field = (number, label) => {
    const line = section(number).split('\n').find(line => line.trimStart().startsWith('- ' + label + ':'))
    assert.ok(line, 'approval field exists: ' + label)
    return line.match(/`([^`]+)`/)[1]
  }
  // Approval fixtures retain historic guillemets as evidence. Canonical copy
  // uses **...** markers rendered as .text-emphasis, preserving every word.
  const emphasis = value => value.replaceAll(String.fromCharCode(0xAB), '**').replaceAll(String.fromCharCode(0xBB), '**')
  const digital = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/home-digital-space-approved.json'), 'utf8'))
  const home = section(1)
  const about = section(5).split('Replace with this exact text:\n')[1].trim().split('\n\n')
  const canonicalSource = fs.readFileSync(path.join(root, 'docs/brand/digital-space-canonical-copy.md'), 'utf8')
  const canonicalParagraphs = [1, 2, 3].map(number => canonicalSource.split('## P' + number + '\n\n')[1].split('\n')[0])
  return {
    home: {title: digital.T, body: digital.L, explore: digital.S4,
      domains: ['01', '02', '03'].map(n => emphasis(home.split('- Card ' + n)[1].match(/: `([^`]+)`/)[1])),
      catalog: emphasis(home.match(/Keep paragraph: `([^`]+)`/)[1]),
      courses: [...home.matchAll(/- Course card [^\n]+: `([^`]+)`/g)].map((m,index) => index === 1 ? 'עשרה פרקים על התייבשות כרונית בשגרה, על צמא שקט ועל ההבדל בין לשתות מים לבין רוויה של הגוף.' : emphasis(m[1]))},
    water: {title: 'מים מרווים - סדרה על התייבשות כרונית',
      body: 'סדרה דיגיטלית על צמא שקט, התייבשות כרונית בשגרה, וההבדל בין לשתות מים לבין ספיגה אמיתית בגוף.',
      heading: 'על מה הסדרה',
      story: 'בנושא של מים רוב השיח תקוע בין **פשוט תשתה יותר** לבין הבטחות של משווקי מכשירים. בסדרה הזו אני מרכז את הממצאים, השאלות וההשערות הסבירות שאספתי על איך הגוף מתמודד עם מחסור מתמשך בנוזלים. התוכן לימודי בלבד ואינו ייעוץ רפואי.'},
    systems: {body: emphasis(field(3, 'Hero')), card: emphasis(field(3, 'Card 01'))},
    courses: {body: emphasis(field(4, 'Intro paragraph')), cards: [...section(4).matchAll(/- Card [^\n]+: `([^`]+)`/g)].map((m,index) => index === 1 ? 'עשרה פרקים על התייבשות כרונית בשגרה, על צמא שקט ועל ההבדל בין לשתות מים לבין רוויה של הגוף.' : emphasis(m[1]))},
    about: {paragraphs: [...canonicalParagraphs, emphasis(about[3])], areas: []},
    method: emphasis(section(6).split('clean heading: `')[1].split('`')[0]),
  }
}
function approvedOrigin(value) {
  const url = new URL(value)
  assert.equal(url.origin, value, 'origin only')
  assert.ok(url.origin === 'https://course-hub-private-preview.onrender.com' ||
    url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'staging or loopback only')
  return url.origin
}
const plain = value => value.replaceAll('**', '')
async function exact(locator, value) {
  assert.equal(await locator.count(), 1)
  assert.equal(await locator.isVisible(), true)
  assert.equal(await locator.textContent(), plain(value))
}
async function verifyCopy(page, route, expected) {
  const bodyText = await page.locator('body').textContent()
  assert.doesNotMatch(bodyText, /[\u2013\u2014]/u, route + ' complete rendered text uses plain hyphens')
  assert.doesNotMatch(bodyText, new RegExp('[' + String.fromCharCode(171, 187) + ']'), route + ' complete rendered text has no guillemets')
  assert.doesNotMatch(bodyText, /\*\*/u, route + ' complete rendered text has no emphasis markers')
  const heading = id => page.locator('#' + id + ' .site-section-heading')
  assert.equal(await page.locator('main').count(), 1)
  assert.equal(await page.locator('h1').count(), 1)
  if (route === '/') {
    await exact(page.locator('h1'), expected.home.title)
    await exact(page.locator('.site-hero-copy > p:not(.site-eyebrow)'), expected.home.body)
    assert.equal(await page.locator('.site-hero-note').count(), 0)
    await exact(heading('explore').locator('p'), expected.home.explore)
    assert.equal(await page.locator('#explore .site-actions a').count(), 0)
    assert.equal(await heading('catalog').locator('.site-eyebrow').count(), 0)
    await exact(heading('catalog').locator('p'), expected.home.catalog)
    for (const [i, body] of expected.home.domains.entries()) await exact(page.locator('#explore .site-card').nth(i).locator('p'), body)
    for (const [i, body] of expected.home.courses.entries()) await exact(page.locator('#catalog .site-card').nth(i).locator('p'), body)
    const links = page.locator('main a[href="/courses"]').filter({hasText: 'לכל הקורסים במרחב'})
    assert.equal(await links.count(), 1, 'exactly one bottom course catalog CTA')
    const bottom = await links.boundingBox(), cards = await page.locator('#catalog .site-catalog-grid').boundingBox()
    assert.ok(bottom.y >= cards.y + cards.height)
    const about = page.locator('.site-hero a[href="/about"]')
    await about.click()
    assert.equal(new URL(page.url()).pathname, '/about')
    await page.goBack({waitUntil: 'networkidle'})
  } else if (route === '/about') {
    assert.deepEqual(await page.locator('main p').allTextContents(), expected.about.paragraphs)
    assert.deepEqual(await page.locator('main li').allTextContents(), expected.about.areas)
    const contact = page.locator('main a[href^="mailto:"]')
    assert.equal(await contact.count(), 1)
    assert.equal(await contact.getAttribute('dir'), 'ltr')
    assert.equal(await contact.getAttribute('href'), 'mailto:' + await contact.textContent())
  } else if (route === '/water') {
    await exact(page.locator('h1'), expected.water.title)
    await exact(page.locator('.site-hero-copy > p:not(.site-eyebrow)'), expected.water.body)
    await exact(heading('water-story').locator('h2'), expected.water.heading)
    await exact(heading('water-story').locator('p'), expected.water.story)
    await exact(heading('water-updates').locator('h2'), expected.water.updates)
    assert.equal(await page.locator('#water-story .site-eyebrow, #water-updates .site-eyebrow').count(), 0)
    const anchor = page.locator('.site-hero a[href="#water-updates"]')
    await anchor.click()
    assert.equal(new URL(page.url()).hash, '#water-updates')
    assert.equal(await page.locator('#water-updates form').count(), 1)
  } else if (route === '/systems') {
    await exact(page.locator('.site-hero-copy > p:not(.site-eyebrow)'), expected.systems.body)
    await exact(page.locator('#guides .site-card').first().locator('p'), expected.systems.card)
    assert.equal(await page.locator('#explore').count(), 0)
  } else if (route === '/courses') {
    await exact(heading('catalog').locator('p'), expected.courses.body)
    assert.equal(await heading('catalog').locator('.site-eyebrow').count(), 0)
    for (const [i, body] of expected.courses.cards.entries()) await exact(page.locator('#catalog .site-card').nth(i).locator('p'), body)
  } else {
    await exact(heading('method').locator('h2'), expected.method)
    assert.equal(await heading('method').locator('.site-eyebrow').count(), 0)
  }
}
async function runApprovedSiteCopy({browser, baseUrl, outDir, root}) {
  const base = approvedOrigin(baseUrl), expected = expectedCopy(root), cells = []
  fs.mkdirSync(outDir, {recursive: true})
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const height = width === 390 ? 844 : 900
    const context = await browser.newContext({viewport: {width, height}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
    try {
      await context.addCookies([{name: 'tdspace-theme', value: theme, url: base}])
      await context.addInitScript(mode => {
        localStorage.setItem('tdspace-preview-theme', mode)
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.removeAttribute('data-light')
          document.documentElement.removeAttribute('data-dark')
          document.documentElement.setAttribute('data-' + mode, '')
        })
      }, theme)
      await context.route('**/*', route => {
        const request = route.request(), url = new URL(request.url())
        const allowedImage = request.resourceType() === 'image' && url.protocol === 'https:' && ['images.unsplash.com', 'images.pexels.com'].includes(url.hostname)
        return ['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && (url.origin === base || allowedImage) ? route.continue() : route.abort()
      })
      const page = await context.newPage()
      for (const route of routes) {
        const response = await page.goto(base + route, {waitUntil: 'networkidle', timeout: 45000})
        assert.equal(response.status(), 200)
        await page.evaluate(async () => {await document.fonts.ready})
        await verifyCopy(page, route, expected)
        await page.evaluate(() => scrollTo(0, 0))
        const geometry = await page.evaluate(() => ({
          rtl: document.documentElement.dir,
          overflow: document.documentElement.scrollWidth > innerWidth,
          background: getComputedStyle(document.querySelector('.site-content') || document.body).backgroundColor,
        }))
        assert.equal(geometry.rtl, 'rtl')
        assert.equal(geometry.overflow, false, route + ' has no horizontal overflow')
        const screenshot = await captureMaskedScreenshot(page, {fullPage: true, emailRequired: route === '/about'})
        const file = (route === '/' ? 'home' : route.slice(1).replaceAll('/', '-')) + '-' + width + 'x' + height + '-' + theme + '.png'
        fs.writeFileSync(path.join(outDir, file), screenshot.bytes)
        cells.push({route, width, height, theme, geometry, masking: screenshot.masking, screenshot: file})
      }
    } finally {await context.close()}
  }
  for (const route of routes) for (const width of [390, 1280]) {
    const pair = cells.filter(cell => cell.route === route && cell.width === width)
    assert.notEqual(pair[0].geometry.background, pair[1].geometry.background, 'theme changes canvas')
  }
  fs.writeFileSync(path.join(outDir, 'approved-site-copy.json'), JSON.stringify({source: 'public-read-only', cells}, null, 2))
  return cells
}
module.exports = {runApprovedSiteCopy, expectedCopy, approvedOrigin}
if (require.main === module) (async () => {
  const root = process.env.SITE_SOURCE || path.resolve(__dirname, '../..')
  assert.ok(process.env.OUT_DIR, 'OUT_DIR required')
  const {chromium} = require('/srv/ops/qa/node_modules/playwright')
  const browser = await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {await runApprovedSiteCopy({browser, root, baseUrl: process.env.BASE_URL, outDir: process.env.OUT_DIR})}
  finally {await browser.close()}
})().catch(() => {console.error('approved-site-copy-qa-failed'); process.exitCode = 1})
