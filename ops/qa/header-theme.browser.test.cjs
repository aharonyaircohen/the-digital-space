'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const {decodePngRgba} = require('./visual-baseline.cjs')

test('avatar capture preserves circular surface while hiding every initial and photo', async () => {
  const {chromium} = require('playwright')
  const browser = await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({viewport: {width, height: 200}})
      await page.route('**/*', route => route.abort())
      const captures = []
      for (const identity of ['A', 'ש', '<img style="width:36px;height:36px;background:red" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'36\' height=\'36\'%3E%3Crect width=\'36\' height=\'36\' fill=\'red\'/%3E%3C/svg%3E">']) {
        await page.setContent(`<body style="margin:0;background:${theme === 'light' ? '#fff' : '#222'}"><div class="MuiAvatar-root" style="position:absolute;left:20px;top:20px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:50%;width:36px;height:36px;background:#d9b66f;color:#14272b;font:20px Arial">${identity}</div></body>`)
        const before = await page.locator('.MuiAvatar-root').innerHTML()
        const capture = await captureMaskedScreenshot(page, {anonymizeAvatars: true})
        assert.equal(await page.locator('.MuiAvatar-root').innerHTML(), before, 'live identity DOM is untouched')
        const png = decodePngRgba(capture.bytes)
        assert.equal(png.ok, true)
        const pixel = (x, y) => [...png.rgba.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3)]
        assert.deepEqual(pixel(38, 23), [217, 182, 111], 'avatar surface must survive privacy capture')
        const shell = theme === 'light' ? 255 : 34
        assert.deepEqual(pixel(20, 20), [shell, shell, shell], 'round corners must survive')
        captures.push(capture.bytes)
      }
      assert.deepEqual(captures[0], captures[1], 'different initials produce identical anonymous pixels')
      assert.deepEqual(captures[0], captures[2], 'photos cannot leak through the anonymous capture')
      await page.close()
    }
  } finally {await browser.close()}
})

test('real rendered header rejects broken logo, navigation, theme control and black square', async () => {
  const {inspectHeader} = require('./header-theme.cjs')
  const {chromium} = require('playwright')
  const browser = await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    for (const width of [390,1280]) for (const theme of ['light','dark']) {
      const page = await browser.newPage({viewport:{width,height:200}})
      await page.route('**/*', route => route.abort())
      await page.setContent(`<body style="margin:0;background:${theme==='light'?'white':'#222'}"><header id="learner-top" style="display:flex;align-items:center;gap:8px;height:60px">
        <a id="learner-brand"><img width="32" height="32" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='15' fill='gold'/%3E%3C/svg%3E"></a>
        <a id="${width<600?'learner-mobile-nav-trigger':'learner-desktop-courses'}">Courses</a>
        <div role="radiogroup"><button role="radio" aria-checked="true">L</button><button role="radio" aria-checked="false">D</button><button role="radio" aria-checked="false">S</button></div>
        <div class="MuiAvatar-root" style="width:36px;height:36px;border-radius:50%;background:#d9b66f;color:#14272b">A</div></header>`)
      const inspect = () => inspectHeader(page,{signedIn:true,width})
      assert.deepEqual((await inspect()).failures,[])
      for (const [selector,mutation,expected] of [
        ['#learner-brand img','el.src="data:,broken"','header-logo-unloaded'],
        [`#${width<600?'learner-mobile-nav-trigger':'learner-desktop-courses'}`,'el.style.display="none"','header-navigation-missing'],
        ['[role="radio"]','el.disabled=true','header-theme-unready'],
        ...(width>=600?[['.MuiAvatar-root','el.style.borderRadius="0";el.style.background="black";el.style.color="black"','header-avatar-shape']]:[]),
      ]) {
        const original = await page.locator(selector).first().evaluate(el=>({style:el.getAttribute('style'),src:el.getAttribute('src')}))
        await page.locator(selector).first().evaluate((el,mutation)=>{Function('el',mutation)(el)},mutation)
        assert.ok((await inspect()).failures.includes(expected),expected)
        await page.locator(selector).first().evaluate((el,original)=>{el.disabled=false;for(const attr of ['style','src']){if(original[attr]===null)el.removeAttribute(attr);else el.setAttribute(attr,original[attr])}},original)
        if(selector.endsWith('img')) await page.locator(selector).evaluate(el=>el.decode())
      }
      await page.close()
    }
  } finally {await browser.close()}
})
