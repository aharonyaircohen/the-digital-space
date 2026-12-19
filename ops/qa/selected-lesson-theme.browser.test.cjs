'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {inspectSelectedLesson} = require('./selected-lesson-theme.cjs')

test('video checks sample direct text, duration, chips, hover and missing targets', async () => {
  const {chromium} = require('playwright')
  const browser = await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({viewport: {width, height: 500}})
      await page.route('**/*', route => route.abort())
      const fixture = async extra => page.setContent(`<style>
        body {padding:30px;background:#090c1c;color:white}
        button {display:block;margin:20px;padding:20px;background:#090c1c;color:white;transition:background-color 150ms linear}
        .Mui-selected:hover {background:#171638}
        .duration {color:#b9b3d6}
        .chip {background:rgba(255,255,255,.1);color:white}
        @media(max-width:899px){.Mui-selected{display:none}}
        ${extra || ''}
      </style><button class="MuiListItemButton-root Mui-selected"><span class="title">QA 1</span><span class="duration">01:23</span><span class="chip">Current</span></button>
      <button id="watch">Watch title<span>YouTube</span></button>`)
      await fixture()
      const result = await inspectSelectedLesson(page)
      assert.equal(result.ok, true)
      assert.equal(result.mobileRow, width < 900 ? 'not-applicable-collapsed' : null)
      assert.equal(await page.locator('#watch').evaluate(el => el.matches(':hover')), false, 'pointer restored')
      for (const [css, state] of [
        ...(width >= 900 ? [
          ['.title {color:#111}', 'selected'],
          ['.duration {color:#111}', 'selected'],
          ['.Mui-selected:hover {background:white}', 'selected-hover'],
          ['.chip {background:white;color:rgba(0,0,0,.01)}', 'selected'],
        ] : []),
        ['#watch {background:white;color:white} #watch span {color:black}', 'watch-hover'],
        ['#watch {display:none}', 'watch-hover'],
      ]) {
        await fixture(css)
        const bad = await inspectSelectedLesson(page)
        assert.equal(bad.ok, false, css)
        assert.ok(bad.failures.some(f => f.state === state), css)
        assert.equal(await page.locator('#watch').evaluate(el => el.matches(':hover')), false)
      }
      if (width >= 900) {
        await fixture()
        await page.locator('.Mui-selected').evaluate(el => el.textContent = '')
        assert.ok((await inspectSelectedLesson(page)).failures.some(f => f.reason === 'text-samples-missing'))
        await fixture('.Mui-selected {display:none}')
        assert.ok((await inspectSelectedLesson(page)).failures.some(f => f.reason === 'selected-target-count'))
      }
      await page.close()
    }
  } finally { await browser.close() }
})
