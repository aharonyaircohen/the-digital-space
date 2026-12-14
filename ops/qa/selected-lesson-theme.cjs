'use strict'
const {parseCssRgb, compositeRgb, relativeLuminance} = require('./visual-baseline.cjs')

// Collect colors only: never return rendered user text from the browser.
async function samplesFor(locator) {
  const raw = await locator.evaluate(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const samples = []
    while (walker.nextNode()) {
      const node = walker.currentNode, el = node.parentElement
      if (!node.textContent.trim() || !el || getComputedStyle(el).visibility !== 'visible') continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      const background = []
      for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) background.push(getComputedStyle(ancestor).backgroundColor)
      samples.push({foreground: getComputedStyle(el).color, background})
    }
    return samples
  })
  return raw.map(sample => {
    let background = {r: 255, g: 255, b: 255, a: 1}
    for (const color of [...sample.background].reverse()) {
      const parsed = parseCssRgb(color)
      if (!parsed) throw Error('selected-lesson-color-unresolved')
      background = compositeRgb(parsed, background)
    }
    const foreground = parseCssRgb(sample.foreground)
    if (!foreground) throw Error('selected-lesson-color-unresolved')
    const values = [relativeLuminance(compositeRgb(foreground, background)), relativeLuminance(background)].sort((a, b) => a - b)
    return {ratio: (values[1] + 0.05) / (values[0] + 0.05)}
  })
}

async function hoverAndSettle(target) {
  await target.hover()
  await target.evaluate(async el => {
    // Force style resolution so CSS transitions exist before observing them.
    getComputedStyle(el).backgroundColor
    const animations = el.getAnimations({subtree: true})
    let timer
    try {
      await Promise.race([
        Promise.all(animations.map(animation => animation.finished.catch(() => {}))),
        new Promise((_, reject) => {timer = setTimeout(() => reject(Error('selected-lesson-transition-timeout')), 1000)}),
      ])
    } finally {clearTimeout(timer)}
  })
}

// Supplemental full48 check, after screenshot capture. No playback activation.
async function inspectSelectedLesson(page) {
  const samples = [], failures = []
  const collect = async (target, state) => {
    const values = await samplesFor(target)
    if (!values.length) failures.push({state, reason: 'text-samples-missing'})
    for (const value of values) if (value.ratio < 4.5) failures.push({state, reason: 'color-contrast', ...value})
    samples.push({state, values})
  }
  try {
    const rows = page.locator('.MuiListItemButton-root.Mui-selected:visible')
    const count = await rows.count(), desktop = page.viewportSize().width >= 900
    if (count !== (desktop ? 1 : 0)) failures.push({state: 'selected', reason: 'selected-target-count'})
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i)
      await collect(row, 'selected')
      await hoverAndSettle(row)
      await collect(row, 'selected-hover')
    }
    const watch = page.getByRole('button', {name: /YouTube/u})
    if (await watch.count() !== 1 || !await watch.isVisible()) failures.push({state: 'watch-hover', reason: 'watch-target-missing'})
    else {
      await hoverAndSettle(watch)
      await collect(watch, 'watch-hover')
    }
  } finally { await page.mouse.move(0, 0) }
  return {ok: failures.length === 0, mobileRow: page.viewportSize().width < 900 ? 'not-applicable-collapsed' : null, samples, failures}
}
module.exports = {inspectSelectedLesson}
