import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const base = process.env.TOOLTIP_BASE_URL

// Run against a local production build with PLAYWRIGHT_CORE pointing at an installed package.
test('login tooltips meet AA in dark mode and retain the MUI light colors', { skip: !base, timeout: 120000 }, async () => {
  const url = new URL(base)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'local proof only')
  const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const results = []
  const failures = []
  const shots = process.env.SCREENSHOT_DIR
  if (shots) mkdirSync(shots, { recursive: true })
  try {
    for (const width of [390, 1280]) {
      for (const theme of ['dark', 'light']) {
        const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: theme })
        try {
          await context.addCookies([{ name: 'tdspace-theme', value: theme, url: url.origin }])
          await context.addInitScript(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
          const page = await context.newPage()
          const response = await page.goto(new URL('/login', url).href, { waitUntil: 'networkidle' })
          assert.equal(response.status(), 200)
          await page.locator(`html[data-${theme}]`).waitFor()
          // Focus the existing mobile navigation / desktop theme trigger without opening its menu.
          const trigger = page.getByRole('button', { name: width === 390 ? 'תפריט ניווט' : 'ערכת צבעים', exact: true })
          await page.evaluate(() => {
            window.tooltipEntryFrames = new Promise(resolve => {
              const frames = []
              let attempts = 0
              const sample = () => {
                const tooltip = document.querySelector('.MuiTooltip-tooltip')
                if (tooltip) frames.push(Number(getComputedStyle(tooltip).opacity))
                if (frames.length >= 20 || ++attempts >= 120) resolve(frames)
                else requestAnimationFrame(sample)
              }
              requestAnimationFrame(sample)
            })
          })
          await trigger.focus()
          await trigger.hover()
          const tooltip = page.locator('.MuiTooltip-tooltip')
          await tooltip.waitFor({ state: 'visible' })
          await tooltip.evaluate(async element => {
            await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished))
          })
          await page.waitForFunction(() => getComputedStyle(document.querySelector('.MuiTooltip-tooltip')).opacity === '1')
          const entryOpacity = await page.evaluate(() => window.tooltipEntryFrames)
          assert.ok(entryOpacity.length, 'observed tooltip entry frames')
          if (theme === 'dark' && entryOpacity.some(opacity => opacity > 0 && opacity < 1)) {
            failures.push(`${width}/dark: tooltip fades through unreadable intermediate opacity`)
          }
          const sample = await tooltip.evaluate(element => {
            const style = getComputedStyle(element)
            const rgba = color => {
              const canvas = document.createElement('canvas')
              canvas.width = canvas.height = 1
              const ctx = canvas.getContext('2d')
              ctx.fillStyle = color
              ctx.fillRect(0, 0, 1, 1)
              return Array.from(ctx.getImageData(0, 0, 1, 1).data)
            }
            const over = (fg, bg) => fg.slice(0, 3).map((value, i) => value * fg[3] / 255 + bg[i] * (1 - fg[3] / 255))
            const ancestors = []
            for (let node = element.parentElement; node; node = node.parentElement) ancestors.unshift(node)
            let backdrop = [255, 255, 255]
            for (const node of ancestors) backdrop = over(rgba(getComputedStyle(node).backgroundColor), backdrop)
            const background = over(rgba(style.backgroundColor), backdrop)
            const foreground = over(rgba(style.color), background)
            const luminance = rgb => rgb.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
              .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0)
            const [low, high] = [luminance(foreground), luminance(background)].sort((a, b) => a - b)
            return { color: style.color, backgroundColor: style.backgroundColor, foreground, background, ratio: (high + 0.05) / (low + 0.05),
              lightColor: getComputedStyle(element).getPropertyValue('--mui-palette-common-white').trim(),
              lightBackground: getComputedStyle(element).getPropertyValue('--mui-palette-Tooltip-bg').trim() }
          })
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
          const axe = await page.evaluate(async () => {
            const result = await window.axe.run(document.querySelector('.MuiTooltip-tooltip'), { runOnly: { type: 'rule', values: ['color-contrast'] } })
            return { violations: result.violations, incomplete: result.incomplete }
          })
          if (shots) await page.screenshot({ path: path.join(shots, `${process.env.SHOT_PREFIX || 'after'}-login-${width}-${theme}.png`), fullPage: true })
          results.push({ width, theme, entryOpacity, ...sample, axe })
          if (sample.ratio < 4.5) failures.push(`${width}/${theme}: ${sample.ratio.toFixed(3)}:1`)
          if (axe.violations.length || axe.incomplete.length) failures.push(`${width}/${theme}: axe did not verify contrast`)
          if (theme === 'light') {
            assert.equal(sample.color, 'rgb(255, 255, 255)')
            assert.equal(sample.backgroundColor, 'rgba(97, 97, 97, 0.92)')
          }
        } finally { await context.close() }
      }
    }
  } finally {
    await browser.close()
    if (shots) writeFileSync(path.join(shots, `${process.env.SHOT_PREFIX || 'after'}-contrast.json`), JSON.stringify(results, null, 2) + '\n')
  }
  console.log(JSON.stringify(results.map(({ axe, ...sample }) => ({ ...sample, axeViolations: axe.violations.length, axeIncomplete: axe.incomplete.length }))))
  assert.deepEqual(failures, [])
})
