'use strict'
// Offline browser acceptance for the approved palette. Synthetic content only;
// abort every network request and never submit the unsubscribe form.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const root = path.resolve(process.env.PALETTE_REPO || path.join(__dirname, '../..'))
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const tokens = read('app/tokens.css')
const output = process.env.PALETTE_SHOTS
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
async function measure(page, selector, property = 'color') {
  return page.locator(selector).first().evaluate((element, property) => {
    const color = getComputedStyle(element)[property]
    let parent = element
    while (parent) {
      const fill = getComputedStyle(parent).backgroundColor
      if (!['rgba(0, 0, 0, 0)', 'transparent'].includes(fill)) return {color, fill}
      parent = parent.parentElement
    }
    throw new Error('No opaque fixture background')
  }, property)
}
async function check(page, selector, threshold = 4.5, property = 'color') {
  const {color, fill} = await measure(page, selector, property)
  assert.ok(contrast(color, fill) >= threshold, `${selector} ${property}: ${color} / ${fill} = ${contrast(color, fill)}`)
}
async function matrix(name, html, css, verify) {
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    for (const width of [390, 1280]) for (const theme of ['dark', 'light']) {
      const context = await browser.newContext({viewport:{width, height:900}, colorScheme:theme, reducedMotion:'reduce', locale:'he-IL'})
      try {
        await context.route('**/*', route => route.abort())
        const page = await context.newPage()
        await page.setContent(`<html lang="he" dir="rtl" data-${theme}><style>${tokens}\n${css}</style><body>${html}</body></html>`)
        await verify(page, theme)
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
        if (output) {
          fs.mkdirSync(output, {recursive:true})
          const {bytes} = await captureMaskedScreenshot(page, {fullPage:true, emailRequired:name === 'unsubscribe'})
          fs.writeFileSync(path.join(output, `${name}-${width}-${theme}.png`), bytes)
        }
      } finally {await context.close()}
    }
  } finally {await browser.close()}
}

test('Cosmic Amethyst shell and lilac paper, text, water, border and keyboard focus at 390/1280 RTL', {timeout:60000}, async () => {
  const html = '<main class="site-content"><section class="site-card"><h1>Sample</h1><p>Sample</p><a id="shell-link" href="#paper" style="color:var(--link-accent)">Link</a><span id="water" style="color:var(--water)">Water</span></section><section id="paper" style="background:var(--paper);color:var(--ink);padding:24px"><p id="muted" style="color:var(--ink-muted)">Sample</p><a id="paper-link" href="#paper" style="color:var(--link-accent-paper)">Link</a><input aria-label="Sample" style="border:1px solid var(--line-paper-ui);background:var(--paper);color:var(--ink)"></section><section class="site-signup"><div class="site-form-fields"><label>Sample<input id="signup" aria-label="Sample"></label></div><label class="site-consent"><input id="consent" type="checkbox" checked>Sample</label></section></main>'
  await matrix('shell', html, read('site/site.css'), async (page, theme) => {
    const shell = await page.locator('.site-content').evaluate(el => getComputedStyle(el).backgroundColor)
    assert.equal(shell, theme === 'dark' ? 'rgb(9, 12, 28)' : 'rgb(243, 240, 247)')
    for (const selector of ['.site-card h1','.site-card p','#shell-link','#water','#paper','#muted','#paper-link']) await check(page, selector)
    await check(page, 'input', 3, 'borderTopColor')
    await check(page, '#signup', 3, 'borderTopColor')
    await check(page, '#consent', 3, 'accentColor')
    await page.keyboard.press('Tab')
    assert.equal(await page.locator('#shell-link').evaluate(el => el.matches(':focus-visible')), true)
    await check(page, '#shell-link', 3, 'outlineColor')
  })
})

test('marketing sections retain text and focus contrast in both active shells', {timeout:60000}, async () => {
  const html = read('ops/qa/chi9-guide-faq-fixture.html') + read('ops/qa/chi9-results-fixture.html')
  await matrix('marketing', html, read('public/courses/masa-banishima/design.css'), async page => {
    for (const selector of ['.guide h2','.guide-copy>p:not(.label)', '.guide-note p', '.guide a', '.faq h2', '.faq summary', '.faq details[open] p', '.results-intro h2', '.result-count', '.result-note', '.result-bar data', '.results-source a']) await check(page, selector)
    for (const selector of ['.guide a', '.faq summary', '.results-source a']) {
      await page.locator(selector).first().focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      assert.equal(await page.locator(selector).first().evaluate(el => el.matches(':focus-visible')), true)
      await check(page, selector, 3, 'outlineColor')
    }
    const selection = await page.locator('.guide h2').evaluate(el => {
      const style = getComputedStyle(el, '::selection')
      return {color:style.color, fill:style.backgroundColor}
    })
    assert.ok(contrast(selection.color, selection.fill) >= 4.5, 'selected text remains readable')
    const summary = page.locator('.faq summary').first()
    await summary.focus()
    await page.keyboard.press('Enter')
    assert.equal(await summary.evaluate(el => el.parentElement.open), true)
  })
})

test('standalone unsubscribe keeps cream/indigo links and accessible focus without sending', {timeout:60000}, async () => {
  const view = await import(pathToFileURL(path.join(root, 'app/emails/unsubscribe/view.ts')).href)
  const document = await view.confirmResponse('/emails/unsubscribe?u=synthetic&t=fixture').text()
  const css = document.match(/<style>([\s\S]*?)<\/style>/)[1]
  const body = document.match(/<body>([\s\S]*?)<\/body>/)[1]
  await matrix('unsubscribe', body, css, async page => {
    for (const selector of ['.card h1','.card .lead','.help','.help a','.button.secondary','.button.primary','.footer small']) await check(page, selector)
    await page.locator('.help a').focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    assert.equal(await page.locator('.help a').evaluate(el => el.matches(':focus-visible')), true)
    await check(page, '.help a', 3, 'outlineColor')
    assert.equal(await page.locator('form').getAttribute('method'), 'post')
  })
})
