#!/usr/bin/env node
/*
 * Standalone landing-page scroll check (no Playwright dependency in package.json).
 *
 * Setup (once):
 *   npm install -g playwright            # or: npm install --no-save playwright
 *   npx playwright install chromium      # required browser
 *
 * Run:
 *   NAV_SCROLL_BASE=http://127.0.0.1:8866 NODE_PATH="$(npm root -g)" node scripts/nav-scroll-check.mjs
 *   NAV_SCROLL_BASE=https://tdspace.onrender.com NODE_PATH="$(npm root -g)" node scripts/nav-scroll-check.mjs
 *
 * NAV_SCROLL_BASE defaults to http://127.0.0.1:8866. NODE_PATH is needed when
 * Playwright is installed globally; a local install needs no NODE_PATH.
 */
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'

const require = createRequire(import.meta.url)
let chromium
let devices
try {
  ({chromium, devices} = require('playwright'))
} catch {
  try {
    ({chromium, devices} = require('@playwright/test'))
  } catch {
    console.error('Playwright not found. Install it with: npm install -g playwright && npx playwright install chromium')
    process.exit(1)
  }
}

const base = (process.env.NAV_SCROLL_BASE || 'http://127.0.0.1:8866').replace(/\/$/, '')
const landing = `${base}/courses/masa-banishima`
const failures = []

async function check(name, run) {
  try {
    await run()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures.push(name)
    console.error(`FAIL ${name}: ${error.message}`)
  }
}

async function settle(page) {
  await page.waitForTimeout(120)
  await page.waitForFunction(() => new Promise((resolve) => {
    let last = window.scrollY
    let stable = 0
    const tick = () => {
      stable = Math.abs(window.scrollY - last) < 0.5 ? stable + 1 : 0
      last = window.scrollY
      if (stable >= 4) resolve(true)
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }), null, {timeout: 10000})
}

async function scrollY(page) {
  return page.evaluate(() => window.scrollY)
}

async function toBottom(page) {
  await page.evaluate(() => window.scrollTo({top: document.documentElement.scrollHeight, behavior: 'auto'}))
  await settle(page)
}

async function assertCleared(page, id) {
  await settle(page)
  const box = await page.evaluate((targetId) => {
    const target = document.getElementById(targetId)
    const mast = document.querySelector('header.mast')
    if (!target || !mast) return null
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    return {
      targetTop: target.getBoundingClientRect().top,
      mastBottom: mast.getBoundingClientRect().bottom,
      scrollY: window.scrollY,
      maxScroll,
      atEnd: window.scrollY >= maxScroll - 2,
    }
  }, id)
  assert.ok(box, `#${id} or header.mast missing`)
  assert.ok(box.targetTop >= box.mastBottom - 1, `#${id} is hidden under the sticky header (${JSON.stringify(box)})`)
  // A large gap is only a stacked-offset bug when the page can still scroll the target up.
  // Near the end of the document (#details on a short desktop viewport) the section cannot
  // reach the header, which is the same as the live site before this fix.
  const gap = box.targetTop - box.mastBottom
  if (gap > 32) {
    assert.ok(box.atEnd, `#${id} has a stacked double offset (${JSON.stringify(box)})`)
  }
}

async function assertNotTopFocus(page) {
  const id = await page.evaluate(() => document.activeElement?.id || '')
  assert.notEqual(id, 'top', 'pointer click moved focus to #top')
}

async function arriveFromAnotherPath(page, hash) {
  await page.goto(`${base}/courses/masa-banishima/consent`, {waitUntil: 'domcontentloaded'})
  await page.evaluate((href) => {
    const link = document.createElement('a')
    link.href = href
    link.id = 'nav-scroll-arrival'
    link.textContent = 'arrival'
    document.body.appendChild(link)
  }, `${landing}${hash}`)
  await page.locator('#nav-scroll-arrival').click()
  await page.locator('header.mast').waitFor()
}

async function runViewport(browser, label, contextOptions) {
  const context = await browser.newContext({...contextOptions, locale: 'he-IL'})
  const page = await context.newPage()
  try {
    await page.goto(landing, {waitUntil: 'domcontentloaded'})
    await page.locator('header.mast').waitFor()

    await check(`${label}: RTL document`, async () => {
      assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl')
    })
    await check(`${label}: #top is not the sticky header`, async () => {
      const state = await page.evaluate(() => {
        const top = document.getElementById('top')
        const mast = document.querySelector('header.mast')
        return {
          mastHasTop: mast?.id === 'top',
          position: top ? getComputedStyle(top).position : 'missing',
          topAtDocumentStart: top ? Math.round(top.getBoundingClientRect().top + window.scrollY) : -1,
        }
      })
      assert.equal(state.mastHasTop, false)
      assert.notEqual(state.position, 'sticky')
      assert.equal(state.topAtDocumentStart, 0)
    })
    await check(`${label}: mobile nav stays visible and wrapped`, async () => {
      if (!contextOptions.isMobile) return
      const nav = await page.evaluate(() => {
        const mast = document.querySelector('header.mast')
        const brand = mast?.querySelector('.brand')
        const links = mast?.querySelector('.nav')
        if (!mast || !brand || !links) return null
        return {
          visible: getComputedStyle(links).display !== 'none',
          navTop: links.getBoundingClientRect().top,
          brandBottom: brand.getBoundingClientRect().bottom,
        }
      })
      assert.ok(nav?.visible, 'mobile nav is hidden')
      assert.ok(nav.navTop >= nav.brandBottom - 1, 'mobile nav is not wrapped under the brand')
    })

    for (const id of ['practice', 'journey', 'faq', 'details']) {
      await check(`${label}: header link #${id} clears the sticky header`, async () => {
        await page.evaluate(() => window.scrollTo({top: 0, behavior: 'auto'}))
        await settle(page)
        await page.locator(`header.mast a[href="#${id}"]`).click()
        await assertCleared(page, id)
      })
    }

    await check(`${label}: brand from the bottom reaches y=0`, async () => {
      await toBottom(page)
      assert.ok(await scrollY(page) > 500, 'page did not scroll down')
      await page.locator('header.mast a.brand').click()
      await settle(page)
      assert.ok(await scrollY(page) <= 2, `brand left scrollY at ${await scrollY(page)}`)
      assert.equal(new URL(page.url()).hash, '#top')
      await assertNotTopFocus(page)
    })
    await check(`${label}: brand with hash already #top reaches y=0`, async () => {
      await toBottom(page)
      await page.locator('header.mast a.brand').click()
      await settle(page)
      assert.ok(await scrollY(page) <= 2, `brand left scrollY at ${await scrollY(page)}`)
      await assertNotTopFocus(page)
    })
    await check(`${label}: footer backtop with hash already #top reaches y=0`, async () => {
      await toBottom(page)
      await page.locator('footer a.backtop').click()
      await settle(page)
      assert.ok(await scrollY(page) <= 2, `backtop left scrollY at ${await scrollY(page)}`)
      await assertNotTopFocus(page)
    })
    await check(`${label}: keyboard backtop reaches y=0 and focuses the header brand`, async () => {
      // Links activate with Enter, not Space. First Enter (no hash) should push #top
      // and move focus to the header brand; a second Enter with the hash already #top
      // should not push again.
      await page.goto(landing, {waitUntil: 'domcontentloaded'})
      await page.reload({waitUntil: 'domcontentloaded'})
      await page.locator('header.mast').waitFor()
      let previousLength = await page.evaluate(() => window.history.length)
      for (const [index, note] of ['first Enter', 'Enter with hash already #top'].entries()) {
        await toBottom(page)
        const link = page.locator('footer a.backtop')
        await link.focus()
        assert.equal(await page.evaluate(() => document.activeElement?.matches('footer a.backtop')), true, `${note} did not focus the backtop link`)
        await page.keyboard.press('Enter')
        await settle(page)
        assert.ok(await scrollY(page) <= 2, `${note} left scrollY at ${await scrollY(page)}`)
        assert.equal(new URL(page.url()).hash, '#top')
        const active = await page.evaluate(() => ({
          isBrand: !!document.activeElement?.matches('header.mast a.brand'),
          id: document.activeElement?.id || '',
          stillOnLink: !!document.activeElement?.closest('footer a.backtop'),
        }))
        assert.equal(active.isBrand, true, `${note} did not focus the header brand: ${JSON.stringify(active)}`)
        assert.notEqual(active.id, 'top', `${note} moved focus to the zero-size #top anchor`)
        assert.equal(active.stillOnLink, false, `${note} left focus on the off-screen footer link`)
        const length = await page.evaluate(() => window.history.length)
        assert.equal(length, previousLength + (index === 0 ? 1 : 0), `${note} changed history length unexpectedly`)
        previousLength = length
      }
    })
    await check(`${label}: malformed #% hash does not break later scrolling`, async () => {
      const errors = []
      const onPageError = (error) => errors.push(error.message)
      page.on('pageerror', onPageError)
      try {
        await page.goto(`${landing}#%`, {waitUntil: 'domcontentloaded'})
        await page.reload({waitUntil: 'domcontentloaded'})
        await page.locator('header.mast').waitFor()
        await settle(page)
        assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
        await page.locator('header.mast a[href="#practice"]').click()
        await assertCleared(page, 'practice')
      } finally {
        page.off('pageerror', onPageError)
      }
    })

    await check(`${label}: arrival with #faq from another path`, async () => {
      await arriveFromAnotherPath(page, '#faq')
      assert.equal(new URL(page.url()).hash, '#faq')
      await assertCleared(page, 'faq')
    })
    await check(`${label}: arrival with #top from another path`, async () => {
      await arriveFromAnotherPath(page, '#top')
      await settle(page)
      assert.equal(new URL(page.url()).hash, '#top')
      assert.ok(await scrollY(page) <= 2, `#top arrival left scrollY at ${await scrollY(page)}`)
    })
  } finally {
    await context.close()
  }
}

async function runReducedMotion(browser) {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}, locale: 'he-IL', reducedMotion: 'reduce'})
  const page = await context.newPage()
  try {
    await page.goto(landing, {waitUntil: 'domcontentloaded'})
    await page.locator('header.mast').waitFor()
    await check('reduced motion: scroll-behavior is auto', async () => {
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto')
    })
    await check('reduced motion: backtop reaches y=0', async () => {
      await toBottom(page)
      await page.locator('footer a.backtop').click()
      await settle(page)
      assert.ok(await scrollY(page) <= 2, `backtop left scrollY at ${await scrollY(page)}`)
    })
    await check('reduced motion: section link clears the header', async () => {
      await page.locator('header.mast a[href="#practice"]').click()
      await assertCleared(page, 'practice')
    })
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch({headless: true})
try {
  const iphone13 = devices?.['iPhone 13'] || {
    viewport: {width: 390, height: 844}, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  }
  await runViewport(browser, 'desktop 1280x800', {viewport: {width: 1280, height: 800}})
  await runViewport(browser, 'iPhone 13 390x844', iphone13)
  await runReducedMotion(browser)
} finally {
  await browser.close()
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join(', ')}`)
  process.exitCode = 1
} else {
  console.log('\nAll nav-scroll checks passed.')
}
