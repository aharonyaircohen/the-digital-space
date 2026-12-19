/**
 * Local Chromium check for keyboard-focused MUI button rings, the mobile
 * drawer's scroll clip, and the branded auth night card. Not part of
 * `npm run test:unit` (no Playwright in CI).
 *
 * Dependencies are resolved locally only, in this order:
 *   playwright-core: PLAYWRIGHT_CORE (module path or package directory), then
 *                    createRequire(import.meta.url).resolve('playwright-core').
 *   Chrome:          CHROME_PATH, then PATH (google-chrome / chromium /
 *                    chromium-browser), then /usr/bin/google-chrome.
 *
 * Run with, for example:
 *   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core \
 *     CHROME_PATH=/usr/bin/google-chrome node tests/learner-theme-focus-chrome.mjs
 *
 * If either dependency is missing, this local-only check exits 1 with setup
 * instructions. Set SKIP_CHROME_FOCUS=1 to skip it with exit 0 instead.
 * Screenshots of focused links are written only when U2_FOCUS_SCREENSHOT_DIR
 * is set (never to ux-review by default).
 *
 * Also checks the theme radio group: its 3px ring uses gold on a dark shell
 * and indigo on a light shell (including when the control sits on paper),
 * every radio is at least 44x44, and the whole group is at most 168px at 390.
 *
 * Asserts Tab-focused buttons have outline-style != none:
 *   paper: indigo #4b44b8, night: gold #f4c37d
 * and that the mobile nav's rings fit inside the nav clip: first/last on a
 * short list, and every link while Tab scrolls a 390x500 overflowing list.
 * The auth card's Google button, help/back links and reauthenticate button
 * must be gold on night, while a TextField in its paper inset keeps the indigo notched border.
 */
import assert from 'node:assert/strict'
import { accessSync, constants, existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { themePrePaintScript } from '../app/_theme/persistence.ts'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

if (process.env.SKIP_CHROME_FOCUS === '1') {
  console.log('skip: local Chromium focus check (SKIP_CHROME_FOCUS=1)')
  process.exit(0)
}

function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function findOnPath(name) {
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    const candidate = join(dir, name)
    if (isExecutable(candidate)) return candidate
  }
  return null
}

function findChrome() {
  const configured = process.env.CHROME_PATH?.trim()
  if (configured) {
    if (configured.includes('/')) {
      const path = resolve(configured)
      if (isExecutable(path)) return path
    } else {
      const found = findOnPath(configured)
      if (found) return found
    }
  }
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    const found = findOnPath(name)
    if (found) return found
  }
  return isExecutable('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : null
}

let chromium = null
let playwrightError = null
try {
  const configured = process.env.PLAYWRIGHT_CORE?.trim()
  const spec = configured ? (existsSync(configured) ? resolve(configured) : configured) : 'playwright-core'
  ;({ chromium } = require(require.resolve(spec)))
} catch (error) {
  playwrightError = error
}

const chromePath = findChrome()
const missing = []
if (!chromePath) missing.push('Chrome/Chromium')
if (!chromium) missing.push('playwright-core')

if (missing.length) {
  console.error(`local Chromium focus check requires ${missing.join(' and ')}.`)
  if (playwrightError) console.error(`playwright-core resolution failed: ${playwrightError.message}`)
  console.error('Set PLAYWRIGHT_CORE to a playwright-core module path or package directory (for example /path/to/node_modules/playwright-core).')
  console.error('Set CHROME_PATH to a Chrome/Chromium executable, or put google-chrome, chromium or chromium-browser on PATH.')
  console.error('This is a local-only check; set SKIP_CHROME_FOCUS=1 to skip it with exit 0.')
  process.exit(1)
}

const esbuild = require('esbuild')

function parseRgb(color) {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16))
  const m = color.trim().match(/^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
  assert.ok(m, `expected a parsed color, got ${color}`)
  return m.slice(1, 4).map(Number)
}

function sameColor(a, b) {
  const [ar, ag, ab] = parseRgb(a)
  const [br, bg, bb] = parseRgb(b)
  return ar === br && ag === bg && ab === bb
}

const outdir = await mkdtemp(join(tmpdir(), 'u2-focus-chrome-'))
const entry = join(outdir, 'entry.tsx')
const bundle = join(outdir, 'fixture.js')
const html = join(outdir, 'index.html')
const tokensCss = await readFile(join(root, 'app/tokens.css'), 'utf8')
await writeFile(entry, `
import { mount as mountContrast } from ${JSON.stringify(join(root, 'tests/learner-theme-contrast-fixture.tsx'))}
import { mount as mountNav, learnerMobileNavTriggerId } from ${JSON.stringify(join(root, 'tests/learner-theme-nav-fixture.tsx'))}
import { mount as mountAuth } from ${JSON.stringify(join(root, 'tests/auth-card-focus-fixture.tsx'))}
const style = document.createElement('style')
style.textContent = ${JSON.stringify(tokensCss)}
document.head.append(style)
globalThis.__U2_FIXTURES = { mountContrast, mountNav, mountAuth, learnerMobileNavTriggerId }
`)
await esbuild.build({
  absWorkingDir: root,
  entryPoints: [entry],
  outfile: bundle,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  sourcemap: false,
  alias: {
    'next/navigation': join(root, 'tests/next-navigation-mock.mjs'),
    'next/link': join(root, 'tests/next-navigation-mock.mjs'),
  },
  define: { 'process.env.NODE_ENV': '"test"' },
  logLevel: 'silent',
})
await writeFile(html, `<!doctype html>
<html lang="he" dir="rtl">
  <head><meta charset="utf-8"><title>U2 focus chrome</title><script>${themePrePaintScript}</script></head>
  <body><div id="root"></div><script src="./fixture.js"></script></body>
</html>`)

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
}
const server = createServer(async (req, res) => {
  const name = (req.url || '/').split('?')[0]
  const file = name === '/' || name === '/index.html' ? html : name === '/fixture.js' ? bundle : null
  if (!file) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  const body = await readFile(file)
  res.writeHead(200, { 'content-type': types[name === '/fixture.js' ? '.js' : '.html'] })
  res.end(body)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const url = `http://127.0.0.1:${port}/`

async function maybeScreenshot(page, name) {
  const dir = process.env.U2_FOCUS_SCREENSHOT_DIR?.trim()
  if (!dir) return
  await mkdir(dir, { recursive: true })
  const {captureMaskedScreenshot} = require('../ops/qa/visual-baseline-masking.cjs')
  const {bytes} = await captureMaskedScreenshot(page, {fullPage:false})
  await writeFile(join(dir, name), bytes)
}

async function navLinkRing(page, { label, index }) {
  return page.evaluate(({ label, index }) => {
    const nav = document.querySelector('#learner-mobile-nav nav')
    if (!nav) return { error: 'nav scroll container not found' }
    const links = Array.from(nav.querySelectorAll('a, button'))
    const button = typeof index === 'number' ? links[index] : links.find(el => (el.textContent || '').trim() === label)
    if (!button) return { error: `link not found: ${label ?? index}`, links: links.map(el => (el.textContent || '').trim()) }
    const s = getComputedStyle(button)
    const b = button.getBoundingClientRect()
    const n = nav.getBoundingClientRect()
    const grow = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)
    return {
      label: (button.textContent || '').trim(),
      index: typeof index === 'number' ? index : links.indexOf(button),
      outlineStyle: s.outlineStyle,
      outlineColor: s.outlineColor,
      outlineWidth: s.outlineWidth,
      outlineOffset: s.outlineOffset,
      grow,
      inside: Number.isFinite(grow)
        && b.left - grow >= n.left && b.top - grow >= n.top
        && b.right + grow <= n.right && b.bottom + grow <= n.bottom,
      button: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
      nav: { left: n.left, top: n.top, right: n.right, bottom: n.bottom },
      scrollTop: nav.scrollTop,
      scrollHeight: nav.scrollHeight,
      clientHeight: nav.clientHeight,
      className: button.className,
    }
  }, { label, index })
}

async function tabTo(page, testId) {
  const handle = page.locator(`[data-testid="${testId}"]`)
  await handle.focus()
  // Re-enter via keyboard so Chromium applies :focus-visible and MUI adds Mui-focusVisible.
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))
  assert.equal(focused, testId, `expected focus on ${testId}, got ${focused}`)
}

async function ring(page, testId) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    const s = getComputedStyle(el)
    return {
      outlineStyle: s.outlineStyle,
      outlineColor: s.outlineColor,
      outlineWidth: s.outlineWidth,
      outlineOffset: s.outlineOffset,
      className: el.className,
    }
  }, testId)
}

async function inputNotch(page, testId) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`)
    const root = el?.closest('.MuiOutlinedInput-root') || el
    const notch = root?.querySelector('.MuiOutlinedInput-notchedOutline')
    const border = getComputedStyle(notch || root)
    return {
      borderColor: border.borderColor,
      focused: root?.classList.contains('Mui-focused') ?? false,
      className: root?.className ?? '',
    }
  }, testId)
}

let night
let paper
let controlRings = []
let controlWidth = null
let persistedTab = null
let persistedArrows = null
let authRings = []
let authPassword
let authLightRings = []
let authLightPassword
let firstNav
let lastNav
let overflowLinkCount = 0
let overflowRings = []

const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox'] })
try {
  // Existing whole-theme focus chrome check. The head script paints from the
  // stores, so the historical night-frame ring assertions need explicit dark.
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, locale: 'he-IL' })
  await ctx.addInitScript(() => {
    try {
      document.cookie = 'tdspace-theme=dark; Path=/'
      localStorage.setItem('tdspace-preview-theme', 'dark')
    } catch {
      // about:blank has no storage; the navigation re-runs this on the page origin.
    }
  })
  const page = await ctx.newPage()
  page.on('pageerror', err => console.error('pageerror', err.message))
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
  await page.evaluate(() => globalThis.__U2_FIXTURES.mountContrast(document.getElementById('root')))
  await page.waitForSelector('[data-testid="night-button"]')
  await page.waitForSelector('[data-testid="paper-text-button"]')

  await tabTo(page, 'night-button')
  night = await ring(page, 'night-button')
  await tabTo(page, 'paper-text-button')
  paper = await ring(page, 'paper-text-button')

  // Theme radios: selected button is the one with tabIndex 0 in each mode.
  async function chooseTheme(mode) {
    await page.locator(`[data-testid="shell-theme-mode-${mode}"]`).click()
    await page.waitForFunction(wanted => document.documentElement.hasAttribute(`data-${wanted}`), mode)
  }
  for (const mode of ['dark', 'light']) {
    await chooseTheme(mode)
    for (const place of ['shell', 'paper']) {
      const testId = `${place}-theme-mode-${mode}`
      await tabTo(page, testId)
      controlRings.push({ mode, place, testId, ...await ring(page, testId) })
    }
  }

  // Compact phone layout: three 44px targets in one row, no wrapping.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(100)
  controlWidth = await page.evaluate(() => {
    const group = document.querySelector('[data-testid="theme-control-shell"] [role="radiogroup"]')
    const rect = group.getBoundingClientRect()
    return {
      width: rect.width,
      height: rect.height,
      buttons: Array.from(group.querySelectorAll('[role="radio"]')).map(button => {
        const box = button.getBoundingClientRect()
        return { width: box.width, height: box.height }
      }),
    }
  })
  await maybeScreenshot(page, 'theme-control-390.png')
  await ctx.close()

  // A persisted dark choice must hydrate with the Tab stop on dark, and arrows
  // must start from a directly focused non-selected radio.
  const persistedCtx = await browser.newContext({ viewport: { width: 800, height: 600 }, locale: 'he-IL' })
  const persistedPage = await persistedCtx.newPage()
  persistedPage.on('pageerror', err => console.error('pageerror (persisted dark)', err.message))
  await persistedPage.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
  await persistedPage.evaluate((script) => {
    document.cookie = 'tdspace-theme=dark; Path=/'
    localStorage.setItem('tdspace-preview-theme', 'dark')
    // Re-run the same production head script after seeding stores, before React.
    const prepaint = document.createElement('script')
    prepaint.textContent = script
    document.head.append(prepaint)
    globalThis.__U2_FIXTURES.mountContrast(document.getElementById('root'))
  }, themePrePaintScript)
  await persistedPage.waitForSelector('[data-testid="shell-theme-mode-dark"]')
  await persistedPage.waitForFunction(() => document.documentElement.hasAttribute('data-dark'))
  persistedTab = await persistedPage.evaluate(() => ({
    tabIndexes: Array.from(document.querySelectorAll('[data-testid="theme-control-shell"] [role="radio"]')).map(radio => radio.tabIndex),
    checked: document.querySelector('[data-testid="theme-control-shell"] [aria-checked="true"]')?.getAttribute('data-testid'),
    cookie: document.cookie,
    stored: localStorage.getItem('tdspace-preview-theme'),
  }))
  await persistedPage.locator('[data-testid="shell-theme-mode-light"]').focus()
  await persistedPage.keyboard.press('ArrowRight')
  persistedArrows = await persistedPage.evaluate(() => ({
    focused: document.activeElement?.getAttribute('data-testid'),
    checked: document.querySelector('[data-testid="theme-control-shell"] [aria-checked="true"]')?.getAttribute('data-testid'),
    tabIndexes: Array.from(document.querySelectorAll('[data-testid="theme-control-shell"] [role="radio"]')).map(radio => radio.tabIndex),
  }))
  await persistedCtx.close()

  // Branded auth card: historical night-shell controls use gold under explicit dark;
  // in light mode the same controls must use the readable theme-aware (indigo) focus.
  // The password field inside the paper inset stays indigo in both modes.
  for (const mode of ['dark', 'light']) {
    const authCtx = await browser.newContext({ viewport: { width: 800, height: 900 }, locale: 'he-IL' })
    await authCtx.addInitScript((wanted) => {
      try {
        document.cookie = `tdspace-theme=${wanted}; Path=/`
        localStorage.setItem('tdspace-preview-theme', wanted)
      } catch {
        // about:blank has no storage; the navigation re-runs this on the page origin.
      }
    }, mode)
    const authPage = await authCtx.newPage()
    authPage.on('pageerror', err => console.error(`pageerror (auth ${mode})`, err.message))
    await authPage.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
    await authPage.evaluate(() => globalThis.__U2_FIXTURES.mountAuth(document.getElementById('root')))
    await authPage.waitForFunction(wanted => document.documentElement.hasAttribute(`data-${wanted}`), mode)
    for (const testId of ['auth-google-button', 'auth-help-link', 'auth-back-link', 'auth-reauthenticate-button', 'auth-password-input']) {
      await authPage.waitForSelector(`[data-testid="${testId}"]`)
    }
    // Reauthentication and the password submit are disabled until hydration finishes.
    await authPage.waitForFunction(() => !document.querySelector('[data-testid="auth-reauthenticate-button"]')?.hasAttribute('disabled'))

    const rings = []
    for (const testId of ['auth-google-button', 'auth-help-link', 'auth-back-link', 'auth-reauthenticate-button']) {
      await tabTo(authPage, testId)
      rings.push({ mode, testId, ...await ring(authPage, testId) })
    }
    await maybeScreenshot(authPage, `auth-${mode}-focus.png`)
    await tabTo(authPage, 'auth-password-input')
    const password = await inputNotch(authPage, 'auth-password-input')
    await maybeScreenshot(authPage, `auth-${mode}-paper-field-focus.png`)
    if (mode === 'dark') {
      authRings.push(...rings)
      authPassword = password
    } else {
      authLightRings = rings
      authLightPassword = password
    }
    await authCtx.close()
  }

  // Real MobileLearnerNav at a 390px phone viewport.
  const navCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'he-IL' })
  const navPage = await navCtx.newPage()
  navPage.on('pageerror', err => console.error('pageerror (nav)', err.message))
  await navPage.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
  await navPage.evaluate(() => globalThis.__U2_FIXTURES.mountNav(document.getElementById('root')))
  const triggerId = await navPage.evaluate(() => globalThis.__U2_FIXTURES.learnerMobileNavTriggerId)

  // Wait past the pre-hydration <Button href="/learn">; the real trigger is a button with this id.
  await navPage.waitForFunction((id) => {
    const trigger = document.getElementById(id)
    const stale = document.querySelector('a[aria-label="תפריט ניווט"][href="/learn"]')
    return Boolean(trigger) && trigger.tagName === 'BUTTON' && !stale
  }, triggerId)
  await navPage.locator(`#${triggerId}`).click()
  await navPage.waitForSelector('#learner-mobile-nav nav')
  await navPage.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'סגירת תפריט')

  async function tabToNavLink(label) {
    for (let i = 0; i < 8; i += 1) {
      const active = await navPage.evaluate(() => ({
        text: document.activeElement?.textContent?.trim() ?? '',
        focusVisible: document.activeElement?.classList.contains('Mui-focusVisible') ?? false,
      }))
      if (active.text === label && active.focusVisible) return
      await navPage.keyboard.press('Tab')
    }
    const active = await navPage.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
    throw new Error(`could not Tab to ${label}; stopped at "${active}"`)
  }

  await tabToNavLink('הקורסים שלי')
  firstNav = await navLinkRing(navPage, { label: 'הקורסים שלי' })
  await maybeScreenshot(navPage, 'nav-first-focus.png')
  await tabToNavLink('עזרה ויצירת קשר')
  lastNav = await navLinkRing(navPage, { label: 'עזרה ויצירת קשר' })
  await maybeScreenshot(navPage, 'nav-last-focus.png')
  await navCtx.close()

  // Overflowing drawer: Tab through every link in the real nav scroll container.
  const overflowCtx = await browser.newContext({ viewport: { width: 390, height: 500 }, locale: 'he-IL' })
  const overflowPage = await overflowCtx.newPage()
  overflowPage.on('pageerror', err => console.error('pageerror (overflow nav)', err.message))
  await overflowPage.goto(url, { waitUntil: 'networkidle', timeout: 30000 })
  await overflowPage.evaluate(() => globalThis.__U2_FIXTURES.mountNav(document.getElementById('root'), 20))
  const overflowTriggerId = await overflowPage.evaluate(() => globalThis.__U2_FIXTURES.learnerMobileNavTriggerId)
  await overflowPage.waitForFunction((id) => {
    const trigger = document.getElementById(id)
    const stale = document.querySelector('a[aria-label="תפריט ניווט"][href="/learn"]')
    return Boolean(trigger) && trigger.tagName === 'BUTTON' && !stale
  }, overflowTriggerId)
  await overflowPage.locator(`#${overflowTriggerId}`).click()
  await overflowPage.waitForSelector('#learner-mobile-nav nav')
  await overflowPage.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'סגירת תפריט')

  overflowLinkCount = await overflowPage.evaluate(() => document.querySelectorAll('#learner-mobile-nav nav a, #learner-mobile-nav nav button').length)
  assert.ok(overflowLinkCount >= 23, `expected 20 course links plus home/sample/help, got ${overflowLinkCount}`)
  const overflowScroll = await overflowPage.evaluate(() => {
    const nav = document.querySelector('#learner-mobile-nav nav')
    const s = getComputedStyle(nav)
    return { scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight, scrollPaddingBlock: s.scrollPaddingBlock, scrollMarginBlock: getComputedStyle(nav.querySelector('a, button')).scrollMarginBlock }
  })
  assert.ok(overflowScroll.scrollHeight > overflowScroll.clientHeight + 40, `nav must overflow: ${JSON.stringify(overflowScroll)}`)
  assert.match(overflowScroll.scrollPaddingBlock, /8px/, `nav needs 8px block scroll padding: ${overflowScroll.scrollPaddingBlock}`)
  assert.match(overflowScroll.scrollMarginBlock, /8px/, `nav links need 8px block scroll margin: ${overflowScroll.scrollMarginBlock}`)

  for (let index = 0; index < overflowLinkCount; index += 1) {
    await overflowPage.keyboard.press('Tab')
    const focused = await overflowPage.evaluate((expected) => {
      const nav = document.querySelector('#learner-mobile-nav nav')
      const links = Array.from(nav.querySelectorAll('a, button'))
      const active = document.activeElement
      return {
        inNav: nav.contains(active),
        index: links.indexOf(active),
        expected,
        text: active?.textContent?.trim() ?? '',
        focusVisible: active?.classList.contains('Mui-focusVisible') ?? false,
      }
    }, index)
    assert.ok(focused.inNav && focused.index === focused.expected,
      `Tab ${index + 1} should focus nav link ${index}, got ${JSON.stringify(focused)}`)
    assert.ok(focused.focusVisible, `nav link ${index} ("${focused.text}") should be keyboard-focused`)
    const ring = await navLinkRing(overflowPage, { index })
    overflowRings.push(ring)
    if (index === Math.floor(overflowLinkCount / 2)) await maybeScreenshot(overflowPage, 'nav-overflow-middle-focus.png')
  }
  await overflowCtx.close()
} finally {
  await browser.close()
  server.close()
}

assert.notEqual(night.outlineStyle, 'none', `night outline-style is ${night.outlineStyle}`)
assert.ok(night.outlineStyle && night.outlineStyle !== '', 'night button has an outline-style')
assert.ok(sameColor(night.outlineColor, '#f4c37d'), `night ring should be gold #f4c37d, got ${night.outlineColor} (class=${night.className})`)

assert.notEqual(paper.outlineStyle, 'none', `paper outline-style is ${paper.outlineStyle}`)
assert.ok(paper.outlineStyle && paper.outlineStyle !== '', 'paper button has an outline-style')
assert.ok(sameColor(paper.outlineColor, '#f4c37d'), `dark card ring should be gold #f4c37d, got ${paper.outlineColor} (class=${paper.className})`)

for (const measured of controlRings) {
  assert.notEqual(measured.outlineStyle, 'none', `${measured.testId} outline-style is ${measured.outlineStyle}`)
  assert.ok(measured.outlineStyle && measured.outlineStyle !== '', `${measured.testId} has an outline-style`)
  const expected = measured.mode === 'dark' ? '#f4c37d' : '#4b44b8'
  assert.ok(sameColor(measured.outlineColor, expected),
    `${measured.mode}/${measured.place} control ring should be ${expected}, got ${measured.outlineColor} (class=${measured.className})`)
  assert.equal(measured.outlineWidth, '3px', `${measured.testId} ring width should be 3px, got ${measured.outlineWidth}`)
}
assert.equal(controlRings.length, 4, 'measured the control ring on shell and paper in both modes')
assert.deepEqual(persistedTab?.tabIndexes, [-1, -1, 0], 'persisted dark is the only Tab stop after hydration')
assert.equal(persistedTab?.checked, 'shell-theme-mode-dark', 'dark is checked after hydration')
assert.match(persistedTab?.cookie ?? '', /(?:^|;\s*)tdspace-theme=dark(?:;|$)/, 'raw dark cookie token')
assert.equal(persistedTab?.stored, 'dark', 'raw dark localStorage token')
assert.deepEqual(persistedArrows, {
  focused: 'shell-theme-mode-system',
  checked: 'shell-theme-mode-system',
  tabIndexes: [0, -1, -1],
}, 'ArrowRight from directly focused light moves to system and re-homes the Tab stop')
assert.ok(controlWidth, 'measured the control at 390px')
assert.ok(controlWidth.width <= 168, `control must be <=168px at 390, got ${controlWidth.width}`)
for (const box of controlWidth.buttons) {
  assert.ok(box.width >= 44 && box.height >= 44, `every radio must be >=44x44, got ${JSON.stringify(box)}`)
}

for (const measured of authRings) {
  assert.notEqual(measured.outlineStyle, 'none', `${measured.testId} outline-style is ${measured.outlineStyle}`)
  assert.ok(sameColor(measured.outlineColor, '#f4c37d'),
    `${measured.testId} dark ring should be gold #f4c37d, got ${measured.outlineColor} (class=${measured.className})`)
  assert.equal(measured.outlineWidth, '3px', `${measured.testId} ring width should be 3px, got ${measured.outlineWidth}`)
  assert.equal(measured.outlineOffset, '3px', `${measured.testId} ring offset should be 3px, got ${measured.outlineOffset}`)
}
assert.equal(authRings.length, 4, `measured all four dark auth controls, got ${authRings.length}`)

for (const measured of authLightRings) {
  assert.notEqual(measured.outlineStyle, 'none', `${measured.testId} light outline-style is ${measured.outlineStyle}`)
  assert.ok(sameColor(measured.outlineColor, '#4b44b8'),
    `${measured.testId} light ring should be indigo #4b44b8, got ${measured.outlineColor} (class=${measured.className})`)
  assert.equal(measured.outlineWidth, '3px', `${measured.testId} ring width should be 3px, got ${measured.outlineWidth}`)
  assert.equal(measured.outlineOffset, '3px', `${measured.testId} ring offset should be 3px, got ${measured.outlineOffset}`)
}
assert.equal(authLightRings.length, 4, `measured all four light auth controls, got ${authLightRings.length}`)

// MUI TextFields use the notched outline border, not the 3px :focus-visible ring.
assert.ok(authPassword.focused, `paper-inset field should be Mui-focused, class=${authPassword.className}`)
assert.ok(sameColor(authPassword.borderColor, '#f4c37d'),
  `dark card field border should be gold #f4c37d, got ${authPassword.borderColor} (class=${authPassword.className})`)
assert.ok(authLightPassword?.focused, `light paper-inset field should be Mui-focused, class=${authLightPassword?.className}`)
assert.ok(sameColor(authLightPassword?.borderColor || '', '#4b44b8'),
  `light dark card field border should be gold #f4c37d, got ${authLightPassword?.borderColor} (class=${authLightPassword?.className})`)

for (const ring of [firstNav, lastNav, ...overflowRings]) {
  assert.ok(!ring.error, ring.error ? `${ring.error}: ${JSON.stringify(ring.links ?? [])}` : 'nav link measured')
  assert.notEqual(ring.outlineStyle, 'none', `${ring.label} outline-style is ${ring.outlineStyle}`)
  assert.ok(sameColor(ring.outlineColor, '#4b44b8'), `${ring.label} ring should be indigo #4b44b8, got ${ring.outlineColor} (class=${ring.className})`)
  assert.ok(ring.grow >= 6, `${ring.label} ring should extend at least 6px, got ${ring.grow}px`)
  assert.ok(ring.inside, `${ring.label}[#${ring.index}] ring extends ${ring.grow}px outside the button ${JSON.stringify(ring.button)} but the nav clip is ${JSON.stringify(ring.nav)} (scrollTop=${ring.scrollTop})`)
}

assert.equal(overflowRings.length, overflowLinkCount, `tabbed all overflowing links, got ${overflowRings.length} of ${overflowLinkCount}`)
const middle = overflowRings[Math.floor(overflowLinkCount / 2)]
console.log('ok', { night, paper, controlRings, persistedTab, persistedArrows, controlWidth, authRings, authPassword, firstNav, lastNav, overflowLinkCount, middle })
