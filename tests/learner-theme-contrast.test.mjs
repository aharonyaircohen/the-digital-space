import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Window } from 'happy-dom'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tokensCss = await readFile(join(root, 'app/tokens.css'), 'utf8')
const mockNav = join(root, 'tests/next-navigation-mock.mjs')

function luminance(color) {
  const rgb = parseRgb(color)
  const lin = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function parseRgb(color) {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16) / 255)
  const m = color.trim().match(/^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
  assert.ok(m, `expected a parsed color, got ${color}`)
  return m.slice(1, 4).map(n => Number(n) / 255)
}

function contrast(a, b) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (hi + 0.05) / (lo + 0.05)
}

function cssVar(styles, name) {
  const value = styles.getPropertyValue(name).trim()
  if (value.startsWith('var(')) {
    const inner = value.slice(4, -1).split(',')[0].trim()
    return cssVar(styles, inner) || value
  }
  return value
}

function resolveColor(styles, value) {
  const raw = (value || '').trim()
  if (!raw || raw === 'transparent' || raw === 'currentColor') return raw
  if (raw.startsWith('var(')) return resolveColor(styles, cssVar(styles, raw.slice(4, -1).split(',')[0].trim()) || raw)
  return raw
}

function inkColors(styles) {
  const ink = resolveColor(styles, cssVar(styles, '--ink') || '#182b24')
  const muted = resolveColor(styles, cssVar(styles, '--ink-muted') || '#4d625a')
  return { ink, muted }
}

function isInkFamily(color, styles) {
  const { ink, muted } = inkColors(styles)
  const value = resolveColor(styles, color)
  assert.notEqual(value.toLowerCase(), resolveColor(styles, cssVar(styles, '--gold') || '#f1b875').toLowerCase(), `${color} should not be gold`)
  assert.notEqual(value.toLowerCase(), resolveColor(styles, cssVar(styles, '--on-night-muted') || '#b9c7b9').toLowerCase(), `${color} should not be night muted`)
  const againstInk = contrast(value, ink)
  const againstMuted = contrast(value, muted)
  assert.ok(againstInk < 1.05 || againstMuted < 1.05, `${value} should be ink or ink-muted (ink ${ink}, muted ${muted})`)
  return value
}

function allCss(document) {
  const chunks = []
  for (const node of document.querySelectorAll('style, link[rel="stylesheet"]')) chunks.push(node.textContent || '')
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) chunks.push(rule.cssText)
    } catch {}
  }
  return chunks.join('\n')
}

async function setup() {
  const outdir = await mkdtemp(join(tmpdir(), 'u2-contrast-'))
  const outfile = join(outdir, 'fixture.mjs')
  await esbuild.build({
    absWorkingDir: root,
    entryPoints: [join(root, 'tests/learner-theme-contrast-fixture.tsx')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    sourcemap: false,
    alias: {
      'next/navigation': mockNav,
      'next/link': mockNav,
    },
    define: { 'process.env.NODE_ENV': '"test"' },
    logLevel: 'silent',
  })
  const window = new Window({ url: 'https://test.example.invalid/learn', width: 390, height: 844 })
  const { document } = window
  document.documentElement.lang = 'he'
  document.documentElement.dir = 'rtl'
  const style = document.createElement('style')
  style.textContent = tokensCss
  document.head.append(style)
  const mountNode = document.createElement('div')
  mountNode.id = 'root'
  document.body.append(mountNode)
  const globals = {
    window, document,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLInputElement: window.HTMLInputElement,
    Node: window.Node,
    Element: window.Element,
    Document: window.Document,
    CSSStyleSheet: window.CSSStyleSheet,
    getComputedStyle: (el, pseudo) => window.getComputedStyle(el, pseudo),
    requestAnimationFrame: cb => window.setTimeout(cb, 0),
    cancelAnimationFrame: id => window.clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { mount, unmount } = await import(pathToFileURL(outfile).href)
  mount(mountNode)
  await new Promise(resolve => setTimeout(resolve, 50))
  return { window, document, unmount, outdir }
}

function field(document, testId) {
  const wrap = document.querySelector(`[data-testid="${testId}"]`)
  assert.ok(wrap, testId)
  return wrap.querySelector('.MuiOutlinedInput-root') || wrap
}

function outline(el) {
  return el.querySelector('.MuiOutlinedInput-notchedOutline') || el
}

test('paper surfaces render ink text and AA / 3:1 control states', async () => {
  const { window, document, unmount } = await setup()
  try {
    const computed = el => window.getComputedStyle(el)
    const courseCard = document.querySelector('[data-testid="course-card"]')
    const description = document.querySelector('[data-testid="course-description"]')
    const courseType = document.querySelector('[data-testid="course-type"]')
    const paperBg = computed(courseCard).backgroundColor
    assert.ok(description && courseType && courseCard)
    const descriptionColor = isInkFamily(computed(description).color, computed(courseCard))
    const typeColor = isInkFamily(computed(courseType).color, computed(courseCard))
    assert.ok(contrast(descriptionColor, paperBg) >= 4.5, `description ${descriptionColor} on ${paperBg} is ${contrast(descriptionColor, paperBg).toFixed(2)}`)
    assert.ok(contrast(typeColor, paperBg) >= 4.5, `course type ${typeColor} on ${paperBg} is ${contrast(typeColor, paperBg).toFixed(2)}`)

    const surveyProgress = document.querySelector('[data-testid="survey-progress"]')
    assert.ok(surveyProgress, 'survey progress label')
    const surveyColor = isInkFamily(computed(surveyProgress).color, computed(courseCard))
    const surveyContrast = contrast(surveyColor, paperBg)
    assert.ok(surveyContrast >= 4.5, `survey progress ${surveyColor} on ${paperBg} is ${surveyContrast.toFixed(2)}:1`)

    const paperButton = document.querySelector('[data-testid="paper-text-button"]')
    const paperLink = document.querySelector('[data-testid="paper-link"]')
    const buttonColor = isInkFamily(computed(paperButton).color, computed(courseCard))
    const linkColor = isInkFamily(computed(paperLink).color, computed(courseCard))
    assert.ok(contrast(buttonColor, paperBg) >= 4.5, `text button ${buttonColor} on ${paperBg}`)
    assert.ok(contrast(linkColor, paperBg) >= 4.5, `paper link ${linkColor} on ${paperBg}`)

    const drawer = document.querySelector('#lesson-drawer')
    const drawerEmail = document.querySelector('[data-testid="drawer-email"]')
    const drawerHome = document.querySelector('[data-testid="drawer-home-button"]')
    const drawerCourse = document.querySelector('[data-testid="drawer-course-link"]')
    assert.ok(drawer && drawerEmail && drawerHome && drawerCourse)
    const drawerBg = computed(drawer).backgroundColor
    const emailColor = isInkFamily(computed(drawerEmail).color, computed(drawer))
    const homeColor = isInkFamily(computed(drawerHome).color, computed(drawer))
    const courseLinkColor = isInkFamily(computed(drawerCourse).color, computed(drawer))
    for (const [name, color] of [['email', emailColor], ['drawer home', homeColor], ['drawer course', courseLinkColor]]) {
      assert.ok(contrast(color, drawerBg) >= 4.5, `${name} ${color} on ${drawerBg} is ${contrast(color, drawerBg).toFixed(2)}`)
    }

    const paper = document.querySelector('[data-testid="input-paper"]')
    const paperStyles = computed(paper)
    const focusOnPaper = resolveColor(paperStyles, cssVar(paperStyles, '--focus-on-paper') || '#8c482b')
    const inheritedFocus = resolveColor(paperStyles, cssVar(paperStyles, '--focus'))
    const gold = resolveColor(paperStyles, cssVar(paperStyles, '--gold') || '#f1b875')
    assert.equal(inheritedFocus.toLowerCase(), focusOnPaper.toLowerCase())
    assert.notEqual(inheritedFocus.toLowerCase(), gold.toLowerCase())

    const defaultOutline = outline(field(document, 'input-default'))
    const defaultBorder = computed(defaultOutline).borderColor || computed(defaultOutline).borderTopColor
    assert.ok(contrast(defaultBorder, computed(paper).backgroundColor) >= 3, `default input border ${defaultBorder} on ${computed(paper).backgroundColor} is ${contrast(defaultBorder, computed(paper).backgroundColor).toFixed(2)}`)

    // Hover is unreliable in happy-dom; assert the injected rule uses ink-muted, then force the hover class state if present.
    const hoverRoot = field(document, 'input-hover')
    const styleText = allCss(document)
    assert.match(styleText, /MuiOutlinedInput.*hover[\s\S]{0,200}--ink-muted|--ink-muted[\s\S]{0,80}MuiOutlinedInput/, 'hover border should use --ink-muted')
    hoverRoot.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }))
    hoverRoot.matches = hoverRoot.matches || (() => false)
    const hoverBorder = computed(outline(hoverRoot)).borderColor || computed(outline(hoverRoot)).borderTopColor
    // If the engine applied :hover, require 3:1; otherwise the source rule assertion above stands.
    if (hoverBorder && hoverBorder !== defaultBorder) {
      assert.ok(contrast(hoverBorder, computed(paper).backgroundColor) >= 3, `hover border ${hoverBorder}`)
    }

    const focusRoot = field(document, 'input-focus')
    focusRoot.classList.add('Mui-focused')
    const focusBorder = computed(outline(focusRoot)).borderColor || computed(outline(focusRoot)).borderTopColor
    assert.ok(contrast(focusBorder, computed(paper).backgroundColor) >= 3, `focus border ${focusBorder} on paper is ${contrast(focusBorder, computed(paper).backgroundColor).toFixed(2)}`)
    const focusResolved = resolveColor(paperStyles, focusBorder)
    assert.notEqual(focusResolved.toLowerCase(), gold.toLowerCase(), 'focused input must not use the gold night ring')

    const errorRoot = field(document, 'input-error')
    const errorBorder = computed(outline(errorRoot)).borderColor || computed(outline(errorRoot)).borderTopColor
    const errorText = paper.querySelector('.MuiFormHelperText-root.Mui-error, .MuiFormHelperText-error')
    assert.ok(errorText, 'error helper text')
    assert.ok(contrast(errorBorder, computed(paper).backgroundColor) >= 3, `error border ${errorBorder}`)
    assert.ok(contrast(computed(errorText).color, computed(paper).backgroundColor) >= 4.5, `error text ${computed(errorText).color}`)

    const disabledRoot = field(document, 'input-disabled')
    const disabledColor = computed(disabledRoot).color
    isInkFamily(disabledColor, paperStyles)
    assert.notEqual(resolveColor(paperStyles, disabledColor).toLowerCase(), resolveColor(paperStyles, cssVar(paperStyles, '--on-night') || '#f6eddc').toLowerCase())

    const paperLinkFocus = document.querySelector('[data-testid="paper-link"]')
    const paperButtonFocus = document.querySelector('[data-testid="paper-text-button"]')
    const nightButton = document.querySelector('[data-testid="night-button"]')
    paperLinkFocus.focus({ focusVisible: true })
    paperButtonFocus.focus({ focusVisible: true })
    // happy-dom may not apply :focus-visible; add the class MUI uses for keyboard focus.
    paperButtonFocus.classList.add('Mui-focusVisible')
    nightButton.classList.add('Mui-focusVisible')
    assert.match(styleText, /:focus-visible[^{]*\{[^}]*var\(--focus\)/, 'night and paper focus rings share var(--focus)')
    assert.match(styleText, /Mui-focusVisible[^{]*\{[^}]*var\(--focus\)/, 'Mui-focusVisible restates var(--focus) on buttons')

    const terra = resolveColor(paperStyles, cssVar(paperStyles, '--focus-on-paper') || '#8c482b')
    const paperRing = computed(paperButtonFocus)
    assert.notEqual(paperRing.outlineStyle, 'none', `paper button outline-style is ${paperRing.outlineStyle}`)
    assert.ok(paperRing.outlineStyle && paperRing.outlineStyle !== '', 'paper button has an outline-style')
    const paperRingColor = resolveColor(paperStyles, paperRing.outlineColor)
    assert.equal(paperRingColor.toLowerCase(), terra.toLowerCase(), `paper button ring is terra (got ${paperRingColor})`)
    const paperRingContrast = contrast(paperRingColor, paperBg)
    assert.ok(paperRingContrast >= 3, `paper button ring ${paperRingColor} on ${paperBg} is ${paperRingContrast.toFixed(2)}:1`)

    const nightFrame = document.querySelector('[data-testid="night-frame"]')
    const nightStyles = computed(nightFrame)
    const nightRing = computed(nightButton)
    assert.notEqual(nightRing.outlineStyle, 'none', `night button outline-style is ${nightRing.outlineStyle}`)
    assert.ok(nightRing.outlineStyle && nightRing.outlineStyle !== '', 'night button has an outline-style')
    const nightRingColor = resolveColor(nightStyles, nightRing.outlineColor)
    assert.equal(nightRingColor.toLowerCase(), gold.toLowerCase(), `night button ring is gold (got ${nightRingColor})`)

    const nightLink = document.querySelector('[data-testid="night-link"]')
    const nightFocus = resolveColor(computed(nightLink.parentElement), cssVar(computed(document.body), '--focus') || cssVar(computed(document.documentElement), '--focus'))
    assert.equal(nightFocus.toLowerCase(), gold.toLowerCase(), `night --focus stays gold (got ${nightFocus})`)
  } finally {
    unmount?.()
    window.close()
  }
})
