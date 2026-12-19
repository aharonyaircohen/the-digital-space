'use strict'
// Offline browser acceptance for the Cosmic Amethyst shared hero/CTA tokens and
// the real brand assets. Synthetic content only: every request is aborted, the
// form is never submitted, and screenshots go through the shared masking policy.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(process.env.PALETTE_REPO || path.join(__dirname, '../..'))
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const tokens = read('app/tokens.css')
const output = process.env.COSMIC_SHOTS

function contrast(a, b) {
  const luminance = color => {
    const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(c => {
      c /= 255
      return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
    })
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722
  }
  const values = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (values[1] + .05) / (values[0] + .05)
}

async function matrix(name, html, css, verify) {
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    for (const width of [390, 1280]) for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({viewport: {width, height: 900}, colorScheme: theme, reducedMotion: 'reduce', locale: 'he-IL'})
      try {
        await context.route('**/*', route => route.abort())
        const page = await context.newPage()
        await page.setContent(`<html lang="he" dir="rtl" data-${theme}><style>${tokens}\n${css}</style><body>${html}</body></html>`)
        await verify(page, theme, width)
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
        if (output) {
          fs.mkdirSync(output, {recursive: true})
          const {bytes} = await captureMaskedScreenshot(page, {fullPage: true})
          fs.writeFileSync(path.join(output, `cosmic-${name}-${width}-${theme}.png`), bytes)
        }
      } finally { await context.close() }
    }
  } finally { await browser.close() }
}

// The three layers of the shared gradient, in order. Chromium may serialise
// `transparent` as rgba(0, 0, 0, 0) and add an implicit 0% stop, so assert the
// exact computed colours/positions rather than a brittle whole-string match.
const SHARED_LAYERS = [
  ['at 80% 15%', 'rgba(244, 195, 125, 0.2)', '46%'],
  ['at 16% 12%', 'rgba(155, 93, 229, 0.44)', '58%'],
  ['linear-gradient(135deg', 'rgb(9, 12, 28)', 'rgb(31, 21, 74)', 'rgb(55, 26, 102)', '0%', '50%', '100%'],
]
function assertSharedLayers(image, where) {
  for (const layer of SHARED_LAYERS) for (const part of layer)
    assert.ok(image.includes(part), `${where}: missing ${part} in ${image}`)
  const deep = image.indexOf('rgb(9, 12, 28)')
  const mid = image.indexOf('rgb(31, 21, 74)')
  const end = image.indexOf('rgb(55, 26, 102)')
  assert.ok(deep < mid && mid < end, `${where}: diagonal stop order in ${image}`)
}

async function shade(page) {
  return page.locator('.site-hero-shade').evaluate(el => {
    const image = getComputedStyle(el).backgroundImage
    return {image, layers: (image.match(/gradient\(/g) || []).length}
  })
}

test('home hero overlay consumes the exact shared gradient at 390/1280, light and dark RTL', {timeout: 60000}, async () => {
  const html = '<main class="site-content"><section class="site-hero"><div class="site-hero-shade"></div><div class="site-hero-copy"><h1>דוגמה</h1><p>דוגמה</p></div></section></main>'
  await matrix('hero', html, read('site/site.css'), async (page, theme, width) => {
    const computed = await shade(page)
    assert.equal(computed.layers, 3, `${width}/${theme}: hero shade must have exactly three gradient layers`)
    assertSharedLayers(computed.image, `${width}/${theme}`)
    // Prove the mobile override is active at 390 while the shared gradient survives it.
    const minHeight = await page.locator('.site-hero').evaluate(el => getComputedStyle(el).minHeight)
    assert.equal(minHeight, width === 390 ? '710px' : '720px', `${width}: wrong hero breakpoint`)
    assert.equal(await page.locator('.site-hero-shade').evaluate(el => getComputedStyle(el).backgroundImage), computed.image)
  })
})

test('marketing dark hero uses the shared gradient and light hero keeps its override', {timeout: 60000}, async () => {
  const html = '<section class="hero"><div class="hero-body"><div class="hero-copy"><h1>דוגמה</h1></div></div></section>'
  await matrix('marketing-hero', html, read('public/courses/masa-banishima/design.css'), async (page, theme) => {
    const image = await page.locator('.hero').evaluate(el => getComputedStyle(el).backgroundImage)
    if (theme === 'dark') {
      assert.equal((image.match(/gradient\(/g) || []).length, 3)
      assertSharedLayers(image, 'dark marketing hero')
    } else {
      // The [data-light] override intentionally keeps the independent radial hero.
      assert.ok(image.includes('rgb(236, 231, 246)'), `light hero start: ${image}`)
      assert.ok(image.includes('rgb(237, 232, 246)'), `light hero mid: ${image}`)
      assert.ok(image.includes('rgb(237, 232, 246)'), `light hero end: ${image}`)
      assert.doesNotMatch(image, /135deg/)
    }
  })
})

test('filled CTAs use the gold gradient with on-gold text at both endpoints', {timeout: 60000}, async () => {
  const html = '<main class="site-content"><div class="site-actions"><a id="cta" class="site-button" href="#x">שמור לי מקום<span>←</span></a><a id="secondary" class="site-button site-button-secondary" href="#x">עוד<span>←</span></a></div></main>'
  await matrix('cta', html, read('site/site.css'), async (page, theme, width) => {
    const cta = await page.locator('#cta').evaluate(el => {
      const s = getComputedStyle(el)
      return {color: s.color, fill: s.backgroundColor, image: s.backgroundImage}
    })
    assert.equal(cta.fill, theme === 'light' ? 'rgb(245, 158, 11)' : 'rgb(251, 191, 36)', `${width}/${theme}: gold base`)
    assert.equal(cta.color, 'rgb(24, 16, 4)', `${width}/${theme}: --on-gold text`)
    assert.equal((cta.image.match(/gradient\(/g) || []).length, 1)
    assert.ok(cta.image.includes('135deg'), `${width}/${theme}: CTA gradient angle`)
    assert.ok(cta.image.includes((theme === 'light' ? 'rgb(245, 158, 11) 0%' : 'rgb(251, 191, 36) 0%')), `${width}/${theme}: CTA start`)
    assert.ok(cta.image.includes((theme === 'light' ? 'rgb(217, 119, 6) 100%' : 'rgb(224, 142, 54) 100%')), `${width}/${theme}: CTA end`)
    for (const endpoint of (theme === 'light' ? ['rgb(245, 158, 11)', 'rgb(217, 119, 6)'] : ['rgb(251, 191, 36)', 'rgb(224, 142, 54)']))
      assert.ok(contrast(cta.color, endpoint) >= 4.5, `${width}/${theme}: ${cta.color} on ${endpoint}`)
    const secondary = await page.locator('#secondary').evaluate(el => {
      const s = getComputedStyle(el)
      return {color: s.color, fill: s.backgroundColor, image: s.backgroundImage}
    })
    assert.equal(secondary.fill, 'rgba(0, 0, 0, 0)', `${width}/${theme}: secondary stays transparent`)
    assert.equal(secondary.image, 'none', `${width}/${theme}: secondary has no gradient`)
  })
})

test('real mark artwork has the new gradient and waves, with no residual green', {timeout: 60000}, async () => {
  const card = fs.readFileSync(path.join(root, 'public/courses/masa-banishima/social-card.jpg'))
  const mark = read('public/courses/masa-banishima/mark.svg')
  const icon = read('app/icon.svg')
  for (const svg of [mark, icon]) {
    assert.match(svg, /<linearGradient id="bg"[^>]*><stop stop-color="#121138"\/><stop offset="1" stop-color="#4c2280"\/>/)
    assert.match(svg, /stroke="#f4c37d" stroke-width="3"/)
    assert.match(svg, /stroke="#c4a3ff" stroke-width="1\.6"/)
  }
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    const context = await browser.newContext({viewport: {width: 390, height: 900}, colorScheme: 'dark', locale: 'he-IL'})
    try {
      await context.route('**/*', route => route.abort())
      const page = await context.newPage()
      await page.setContent('<html lang="he" dir="rtl" data-dark><body></body></html>')
      const asset = await page.evaluate(async url => {
        const image = new Image()
        image.src = url
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0)
        const {data, width} = ctx.getImageData(0, 0, canvas.width, canvas.height)
        let maxGreen = 0, green = 0
        for (let i = 0; i < data.length; i += 4) {
          const excess = data[i + 1] - Math.max(data[i], data[i + 2])
          if (excess > maxGreen) maxGreen = excess
          if (excess > 12) green++
        }
        let r = 0, g = 0, b = 0, count = 0
        for (let y = 532; y < 556; y++) for (let x = 100; x < 124; x++) {
          const i = (y * width + x) * 4
          r += data[i]; g += data[i + 1]; b += data[i + 2]; count++
        }
        return {width: canvas.width, height: canvas.height, maxGreen, green,
          mark: [r / count, g / count, b / count]}
      }, 'data:image/jpeg;base64,' + card.toString('base64'))
      assert.equal(asset.width, 1200)
      assert.equal(asset.height, 630)
      assert.equal(asset.green, 0, `residual green pixels (max excess ${asset.maxGreen})`)
      assert.ok(asset.maxGreen < 15, `green channel excess ${asset.maxGreen}`)
      assert.ok(asset.mark[2] > asset.mark[0] + 20, `mark is not amethyst: ${asset.mark}`)
      assert.ok(asset.mark[1] < asset.mark[2], `mark is not violet-led: ${asset.mark}`)
    } finally { await context.close() }
  } finally { await browser.close() }
})


test('refreshed brand assets render at 390/1280 in light and dark RTL', {timeout: 60000}, async () => {
  const files = ['mark.svg', 'hero.svg', 'social-card.jpg']
  const html = files.map(file => {
    const mime = file.endsWith('.svg') ? 'image/svg+xml' : 'image/jpeg'
    const data = fs.readFileSync(path.join(root, 'public/courses/masa-banishima', file)).toString('base64')
    return `<figure><img alt="${file}" src="data:${mime};base64,${data}"></figure>`
  }).join('')
  await matrix('assets', html, 'body{margin:0;padding:24px;background:var(--night);color:var(--on-night)}figure{margin:0 0 24px}img{display:block;max-width:100%;height:auto}figure:first-child img{width:64px}', async page => {
    assert.equal(await page.locator('img').count(), 3)
    for (const image of await page.locator('img').all())
      assert.equal(await image.evaluate(el => el.complete && el.naturalWidth > 0), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  })
})


test('marketing primary CTAs use the same accessible gold paint', {timeout: 60000}, async () => {
  await matrix('marketing-cta', '<a class="button primary" href="#sample">Sample</a>', read('public/courses/masa-banishima/design.css'), async (page, theme) => {
    const paint = await page.locator('.primary').evaluate(el => {
      const style = getComputedStyle(el)
      return {color: style.color, image: style.backgroundImage}
    })
    assert.equal(paint.color, 'rgb(24, 16, 4)')
    assert.ok(paint.image.includes((theme === 'light' ? 'rgb(245, 158, 11) 0%' : 'rgb(251, 191, 36) 0%')))
    assert.ok(paint.image.includes((theme === 'light' ? 'rgb(217, 119, 6) 100%' : 'rgb(224, 142, 54) 100%')))
    for (const endpoint of (theme === 'light' ? ['rgb(245, 158, 11)', 'rgb(217, 119, 6)'] : ['rgb(251, 191, 36)', 'rgb(224, 142, 54)']))
      assert.ok(contrast(paint.color, endpoint) >= 4.5)
  })
})
