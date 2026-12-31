import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { Window } from 'happy-dom'
import {
  parseThemeChoice,
  parseThemeCookie,
  themePrePaintScript,
} from '../app/_theme/persistence.ts'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tokensCss = await readFile(join(root, 'app/tokens.css'), 'utf8')
const mockNav = join(root, 'tests/next-navigation-mock.mjs')

/** Current happy-dom window; lets var() lookups fall back to the document root. */
let currentWindow = null
function rootStyles() {
  return currentWindow?.document?.documentElement
    ? currentWindow.getComputedStyle(currentWindow.document.documentElement)
    : null
}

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

function sameColor(a, b) {
  const [left, right] = [parseRgb(a), parseRgb(b)]
  return left.every((value, index) => value === right[index])
}

function cssVar(styles, name, root = rootStyles()) {
  let value = styles?.getPropertyValue(name)?.trim() || ''
  if (!value && root && root !== styles) value = root.getPropertyValue(name)?.trim() || ''
  if (value.startsWith('var(')) {
    const inner = value.slice(4, -1).split(',')[0].trim()
    return cssVar(styles, inner, root) || value
  }
  return value
}

function resolveColor(styles, value, root = rootStyles()) {
  const raw = (value || '').trim()
  if (!raw || raw === 'transparent' || raw === 'currentColor') return raw
  if (raw.startsWith('var(')) {
    return resolveColor(styles, cssVar(styles, raw.slice(4, -1).split(',')[0].trim(), root) || raw, root)
  }
  return raw
}

function inkColors(styles) {
  const ink = resolveColor(styles, cssVar(styles, '--ink') || '#141033')
  const muted = resolveColor(styles, cssVar(styles, '--ink-muted') || '#474069')
  return { ink, muted }
}

function isInkFamily(color, styles) {
  const { ink, muted } = inkColors(styles)
  const value = resolveColor(styles, color)
  assert.notEqual(value.toLowerCase(), resolveColor(styles, cssVar(styles, '--gold') || '#f4c37d').toLowerCase(), `${color} should not be gold`)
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

function observeColorSchemeWrites(documentElement) {
  const writes = []
  const style = documentElement.style
  const proto = Object.getPrototypeOf(style)
  const desc = Object.getOwnPropertyDescriptor(proto, 'colorScheme')
  if (desc && desc.set && desc.get) {
    Object.defineProperty(style, 'colorScheme', {
      configurable: true,
      enumerable: desc.enumerable ?? true,
      get() { return desc.get.call(style) },
      set(v) {
        writes.push(String(v))
        desc.set.call(style, v)
      },
    })
    return { writes, disconnect() {} }
  }
  const win = documentElement.ownerDocument?.defaultView
  const Obs = win?.MutationObserver || globalThis.MutationObserver
  if (typeof Obs === 'function') {
    let last = style.colorScheme
    const observer = new Obs(() => {
      const next = style.colorScheme
      if (next !== last) {
        last = next
        writes.push(String(next))
      }
    })
    observer.observe(documentElement, { attributes: true, attributeFilter: ['style'], attributeOldValue: true })
    return { writes, disconnect() { observer.disconnect() } }
  }
  return { writes, disconnect() {} }
}

async function setup({ cookie, storage, prefersDark = false, collectColorSchemeWrites = false } = {}) {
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
  currentWindow = window
  const mediaListeners = new Set()
  const mediaState = { matches: prefersDark }
  window.matchMedia = (query) => {
    const mql = {
      media: query,
      onchange: null,
      addEventListener(type, fn) { if (type === 'change') mediaListeners.add(fn) },
      removeEventListener(type, fn) { if (type === 'change') mediaListeners.delete(fn) },
      addListener(fn) { mediaListeners.add(fn) },
      removeListener(fn) { mediaListeners.delete(fn) },
      dispatchEvent() { return true },
    }
    Object.defineProperty(mql, 'matches', {
      get() { return query === '(prefers-color-scheme: dark)' ? mediaState.matches : false },
      configurable: true,
    })
    return mql
  }
  const setSystemPrefersDark = (next) => {
    mediaState.matches = !!next
    const event = { matches: mediaState.matches, media: '(prefers-color-scheme: dark)' }
    for (const fn of [...mediaListeners]) fn(event)
  }
  const { document } = window
  document.documentElement.lang = 'he'
  document.documentElement.dir = 'rtl'
  const style = document.createElement('style')
  style.textContent = tokensCss
  document.head.append(style)
  const mountNode = document.createElement('div')
  mountNode.id = 'root'
  document.body.append(mountNode)
  if (cookie) document.cookie = cookie
  if (storage !== undefined) window.localStorage.setItem('tdspace-preview-theme', storage)

  // The real document runs the production head script synchronously before React.
  // Use that exact script here instead of setting data-* attributes by hand.
  vm.runInNewContext(themePrePaintScript, { window, document })
  const prepaint = {
    dark: document.documentElement.getAttribute('data-dark'),
    light: document.documentElement.getAttribute('data-light'),
    stored: window.localStorage.getItem('tdspace-preview-theme'),
    colorScheme: document.documentElement.style.colorScheme,
  }
  const colorSchemeObserver = collectColorSchemeWrites
    ? observeColorSchemeWrites(document.documentElement)
    : null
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
    matchMedia: (query) => window.matchMedia(query),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { mount, unmount } = await import(pathToFileURL(outfile).href)
  mount(mountNode)
  const choice = parseThemeCookie(cookie) ?? parseThemeChoice(storage) ?? 'system'
  await waitForHydratedTheme(document, choice)
  colorSchemeObserver?.disconnect()
  return {
    window,
    document,
    unmount,
    outdir,
    prepaint,
    setSystemPrefersDark,
    colorSchemeWrites: colorSchemeObserver?.writes ?? null,
  }
}

/** Poll until React has hydrated and the radios reflect the persisted choice. */
async function waitForHydratedTheme(document, choice) {
  const expected = `shell-theme-mode-${choice}`
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    const radios = Array.from(document.querySelectorAll('[data-testid="theme-control-shell"] [role="radio"]'))
    const checked = radios.find(radio => radio.getAttribute('aria-checked') === 'true')
    if (radios.length === 3
      && radios.every(radio => !radio.hasAttribute('disabled'))
      && checked?.getAttribute('data-testid') === expected) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail(`theme control did not hydrate with ${expected} checked`)
}

const shellDelay = (window, ms = 30) => new Promise(resolve => window.setTimeout(resolve, ms))

async function chooseMode(window, document, prefix, mode) {
  const button = document.querySelector(`[data-testid="${prefix}-theme-mode-${mode}"]`)
  assert.ok(button, `${prefix}-theme-mode-${mode}`)
  button.click()
  await shellDelay(window)
}

async function pressModeKey(window, document, prefix, key) {
  const group = document.querySelector(`[data-testid="${prefix}-theme-mode-system"]`)?.closest('[role="radiogroup"]')
  assert.ok(group, `${prefix} radiogroup`)
  group.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await shellDelay(window)
}

/** Read the real computed property (camelCase or kebab-case) and resolve var() to a color. */
function computedColor(styles, property, label, inheritFrom = null) {
  const kebab = property.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)
  let raw = styles[property] || styles.getPropertyValue(kebab)
  if ((!raw || raw === 'inherit') && inheritFrom) {
    raw = inheritFrom[property] || inheritFrom.getPropertyValue(kebab)
  }
  const value = resolveColor(styles, raw)
  assert.ok(value && !value.startsWith('var('), `${label}: ${property} did not resolve (raw ${JSON.stringify(raw)})`)
  parseRgb(value)
  return value
}

function field(document, testId) {
  const wrap = document.querySelector(`[data-testid="${testId}"]`)
  assert.ok(wrap, testId)
  return wrap.querySelector('.MuiOutlinedInput-root') || wrap
}

function outline(el) {
  return el.querySelector('.MuiOutlinedInput-notchedOutline') || el
}

test('dark surfaces render themed text and AA / 3:1 control states', async () => {
  // These historical night-frame focus assertions need an explicit dark choice:
  // with no choice the shell follows the OS and the paper ring is indigo.
  const { window, document, unmount } = await setup({ cookie: 'tdspace-theme=dark', storage: 'dark' })
  try {
    const computed = el => window.getComputedStyle(el)
    const courseCard = document.querySelector('[data-testid="course-card"]')
    const description = document.querySelector('[data-testid="course-description"]')
    const courseType = document.querySelector('[data-testid="course-type"]')
    const paperBg = computed(courseCard).backgroundColor
    assert.ok(description && courseType && courseCard)
    assert.ok(sameColor(paperBg, resolveColor(computed(courseCard), cssVar(computed(courseCard), '--night-2'))), 'dark card uses shell surface')
    const markStyles = computed(document.querySelector('[data-testid="completion-mark"]').firstElementChild)
    assert.ok(contrast(computedColor(markStyles, 'color', 'completion mark'), computedColor(markStyles, 'backgroundColor', 'completion mark')) >= 3, 'completion check remains visible on its green fill')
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
    const focusOnPaper = resolveColor(paperStyles, cssVar(paperStyles, '--focus-on-paper') || '#6d28d9')
    const inheritedFocus = resolveColor(paperStyles, cssVar(paperStyles, '--focus'))
    const gold = resolveColor(paperStyles, cssVar(paperStyles, '--gold') || '#f4c37d')
    assert.equal(inheritedFocus.toLowerCase(), focusOnPaper.toLowerCase())
    assert.equal(inheritedFocus.toLowerCase(), gold.toLowerCase())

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
    assert.equal(focusResolved.toLowerCase(), gold.toLowerCase(), 'dark focused input uses the shell ring')

    const errorRoot = field(document, 'input-error')
    const errorBorder = computed(outline(errorRoot)).borderColor || computed(outline(errorRoot)).borderTopColor
    const errorText = paper.querySelector('.MuiFormHelperText-root.Mui-error, .MuiFormHelperText-error')
    assert.ok(errorText, 'error helper text')
    assert.ok(contrast(errorBorder, computed(paper).backgroundColor) >= 3, `error border ${errorBorder}`)
    assert.ok(contrast(computed(errorText).color, computed(paper).backgroundColor) >= 4.5, `error text ${computed(errorText).color}`)

    const disabledRoot = field(document, 'input-disabled')
    const disabledColor = computed(disabledRoot).color
    isInkFamily(disabledColor, paperStyles)
    assert.notEqual(resolveColor(paperStyles, disabledColor).toLowerCase(), resolveColor(paperStyles, cssVar(paperStyles, '--on-night') || '#f6f4fa').toLowerCase())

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

    const focus = resolveColor(paperStyles, cssVar(paperStyles, '--focus-on-paper') || '#6d28d9')
    const paperRing = computed(paperButtonFocus)
    assert.notEqual(paperRing.outlineStyle, 'none', `paper button outline-style is ${paperRing.outlineStyle}`)
    assert.ok(paperRing.outlineStyle && paperRing.outlineStyle !== '', 'paper button has an outline-style')
    const paperRingColor = resolveColor(paperStyles, paperRing.outlineColor)
    assert.equal(paperRingColor.toLowerCase(), focus.toLowerCase(), `paper button ring is indigo (got ${paperRingColor})`)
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

test('theme control is a deterministic three-button radio group with roving Tab', async () => {
  const { window, document, unmount } = await setup()
  try {
    const group = document.querySelector('[data-testid="theme-control-shell"] [role="radiogroup"]')
    assert.ok(group, 'theme control radiogroup is rendered on the shell')
    assert.equal(group.getAttribute('aria-label'), 'ערכת צבעים')
    const radios = Array.from(group.querySelectorAll('[role="radio"]'))
    assert.equal(radios.length, 3, 'three actual radio buttons, no native select')
    assert.deepEqual(radios.map(radio => radio.tagName), ['BUTTON', 'BUTTON', 'BUTTON'])
    assert.deepEqual(radios.map(radio => radio.getAttribute('type')), ['button', 'button', 'button'])
    assert.deepEqual(radios.map(radio => radio.getAttribute('aria-label')), ['לפי המכשיר, נבחר', 'בהיר, לא נבחר', 'כהה, לא נבחר'])
    assert.ok(radios.every(radio => radio.querySelector('svg[aria-hidden="true"]')), 'icons are decorative')
    assert.equal(radios.filter(radio => radio.getAttribute('aria-checked') === 'true').length, 1)
    assert.deepEqual(radios.map(radio => radio.getAttribute('tabindex')), ['0', '-1', '-1'])
    assert.equal(radios.filter(radio => radio.hasAttribute('disabled')).length, 0, 'control is operable after hydration')

    const paperGroup = document.querySelector('[data-testid="theme-control-paper"] [role="radiogroup"]')
    assert.ok(paperGroup, 'the same control is rendered inside paper surfaces too')
    assert.equal(paperGroup.querySelectorAll('[role="radio"]').length, 3)
  } finally {
    unmount?.()
    window.close()
  }
})

test('a persisted dark choice hydrates with the Tab stop on dark and arrows from direct focus', async () => {
  const { window, document, unmount, prepaint } = await setup({ cookie: 'tdspace-theme=dark', storage: 'dark' })
  try {
    const radios = () => Array.from(document.querySelectorAll('[data-testid="theme-control-shell"] [role="radio"]'))
    assert.equal(prepaint.dark, '', 'the production head script painted dark before React')
    assert.equal(prepaint.light, null, 'the head script did not paint light')
    assert.equal(document.documentElement.getAttribute('data-dark'), '', 'dark is still painted after hydration')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-dark"]').getAttribute('aria-checked'), 'true')
    assert.deepEqual(radios().map(radio => radio.getAttribute('tabindex')), ['-1', '-1', '0'], 'dark is the only Tab stop after hydration')

    // Programmatic focus of a non-selected radio must drive arrow math from that radio.
    document.querySelector('[data-testid="shell-theme-mode-light"]').focus()
    assert.equal(document.activeElement?.getAttribute('data-testid'), 'shell-theme-mode-light')
    await pressModeKey(window, document, 'shell', 'ArrowRight')
    assert.equal(document.activeElement?.getAttribute('data-testid'), 'shell-theme-mode-system')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-system"]').getAttribute('aria-checked'), 'true')
    assert.deepEqual(radios().map(radio => radio.getAttribute('tabindex')), ['0', '-1', '-1'], 'the Tab stop follows the new selection')
  } finally {
    unmount?.()
    window.close()
  }
})

test('explicitly choosing system stores raw tokens in both stores even when it is the implicit default', async () => {
  const { window, document, unmount } = await setup()
  try {
    assert.doesNotMatch(document.cookie, /tdspace-theme=/, 'no choice starts implicit')
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), null)
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-system"]').getAttribute('aria-checked'), 'true')

    await chooseMode(window, document, 'shell', 'system')
    assert.match(document.cookie, /(?:^|;\s*)tdspace-theme=system(?:;|$)/, 'raw cookie token')
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), 'system', 'raw localStorage token')
    const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index))
    assert.deepEqual(keys, ['tdspace-preview-theme'], 'no color-scheme keys are written')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-system"]').getAttribute('aria-checked'), 'true')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-system"]').getAttribute('tabindex'), '0')
  } finally {
    unmount?.()
    window.close()
  }
})

test('theme control changes the MUI attribute, cookie and localStorage with canonical tokens only', async () => {
  const { window, document, unmount } = await setup()
  try {
    await chooseMode(window, document, 'shell', 'dark')
    assert.equal(document.documentElement.getAttribute('data-dark'), '', 'MUI paints dark')
    assert.equal(document.documentElement.hasAttribute('data-light'), false)
    assert.match(document.cookie, /(?:^|;\s*)tdspace-theme=dark(?:;|$)/)
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), 'dark')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-dark"]').getAttribute('aria-checked'), 'true')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-dark"]').getAttribute('tabindex'), '0')

    await chooseMode(window, document, 'paper', 'light')
    assert.equal(document.documentElement.getAttribute('data-light'), '', 'MUI paints light')
    assert.equal(document.documentElement.hasAttribute('data-dark'), false)
    assert.match(document.cookie, /(?:^|;\s*)tdspace-theme=light(?:;|$)/)
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), 'light')
    assert.equal(document.querySelector('[data-testid="paper-theme-mode-light"]').getAttribute('aria-checked'), 'true')

    const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index))
    assert.deepEqual(keys, ['tdspace-preview-theme'], 'only the mode key is persisted; no MUI color-scheme keys')
  } finally {
    unmount?.()
    window.close()
  }
})

test('a dark cookie wins over legacy light LS before any interaction', async () => {
  const { window, document, unmount, prepaint } = await setup({ cookie: 'tdspace-theme=dark', storage: '"light"' })
  try {
    assert.equal(prepaint.dark, '', 'the head script honours the cookie before React')
    assert.equal(prepaint.light, null, 'legacy light never paints')
    assert.equal(prepaint.stored, 'dark', 'legacy LS is migrated before React')
    assert.equal(document.documentElement.getAttribute('data-dark'), '', 'MUI agrees with the dark cookie on first paint')
    assert.equal(document.documentElement.hasAttribute('data-light'), false)
    assert.match(document.cookie, /(?:^|;\s*)tdspace-theme=dark(?:;|$)/)
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), 'dark', 'stale legacy token is migrated')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-dark"]').getAttribute('aria-checked'), 'true')
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-dark"]').getAttribute('tabindex'), '0')
  } finally {
    unmount?.()
    window.close()
  }
})

test('dark cookie keeps native dark through hydration when OS is light (no prepaint flip)', async () => {
  const { window, document, unmount, prepaint, colorSchemeWrites } = await setup({
    cookie: 'tdspace-theme=dark',
    prefersDark: false,
    collectColorSchemeWrites: true,
  })
  try {
    // Pre-paint (real head script) already resolved the cookie to dark while OS is light.
    assert.equal(prepaint.dark, '')
    assert.equal(prepaint.light, null)
    assert.equal(prepaint.colorScheme, 'dark')

    // During mount/hydration MUI may briefly expose mode=undefined before resolving
    // the stored choice. Native color-scheme must never flip to light in that window.
    assert.ok(Array.isArray(colorSchemeWrites), 'color-scheme writes were observed')
    assert.deepEqual(
      colorSchemeWrites.filter(value => value !== 'dark'),
      [],
      `native color-scheme must not transition away from dark during hydration (writes: ${JSON.stringify(colorSchemeWrites)})`,
    )

    // Final hydrated state remains dark (cookie authoritative, OS light ignored).
    assert.equal(document.documentElement.style.colorScheme, 'dark')
    assert.equal(document.documentElement.getAttribute('data-dark'), '')
    assert.equal(document.documentElement.hasAttribute('data-light'), false)
    assert.equal(document.querySelector('[data-testid="shell-theme-mode-dark"]').getAttribute('aria-checked'), 'true')
  } finally {
    unmount?.()
    window.close()
  }
})

test('theme control moves focus and selection with RTL arrows, Up/Down, Home and End', async () => {
  const { window, document, unmount } = await setup()
  try {
    const active = () => document.activeElement?.getAttribute('data-testid')
    const checked = () => document.querySelector('[data-testid="theme-control-shell"] [aria-checked="true"]')?.getAttribute('data-testid')
    const system = document.querySelector('[data-testid="shell-theme-mode-system"]')
    system.focus()
    assert.equal(active(), 'shell-theme-mode-system')

    // RTL: ArrowLeft advances through the visual row to the next choice (light).
    await pressModeKey(window, document, 'shell', 'ArrowLeft')
    assert.equal(active(), 'shell-theme-mode-light')
    assert.equal(checked(), 'shell-theme-mode-light')
    assert.equal(document.documentElement.getAttribute('data-light'), '')

    // ArrowRight goes back toward the start of the row (system).
    await pressModeKey(window, document, 'shell', 'ArrowRight')
    assert.equal(active(), 'shell-theme-mode-system')
    assert.equal(checked(), 'shell-theme-mode-system')

    await pressModeKey(window, document, 'shell', 'ArrowDown')
    assert.equal(active(), 'shell-theme-mode-light')
    await pressModeKey(window, document, 'shell', 'ArrowUp')
    assert.equal(active(), 'shell-theme-mode-system')

    await pressModeKey(window, document, 'shell', 'End')
    assert.equal(active(), 'shell-theme-mode-dark')
    assert.equal(checked(), 'shell-theme-mode-dark')
    assert.equal(document.documentElement.getAttribute('data-dark'), '')

    await pressModeKey(window, document, 'shell', 'Home')
    assert.equal(active(), 'shell-theme-mode-system')
    assert.equal(checked(), 'shell-theme-mode-system')

    const tabIndexes = Array.from(document.querySelectorAll('[data-testid="theme-control-shell"] [role="radio"]'))
      .map(radio => radio.getAttribute('tabindex'))
    assert.deepEqual(tabIndexes, ['0', '-1', '-1'], 'roving Tab stops only on the selected button')
  } finally {
    unmount?.()
    window.close()
  }
})

test('theme control text, selected state and 3px focus ring contrast on shell and paper in both modes', async () => {
  const { window, document, unmount } = await setup()
  try {
    const computed = element => window.getComputedStyle(element)
    const expectations = {
      dark: { surface: '#16153a', text: '#f6f4fa', ring: '#fbbf24', selectedBg: '#fbbf24', selectedInk: '#181004' },
      light: { surface: '#ede8f6', text: '#141033', ring: '#6d28d9', selectedBg: '#6d28d9', selectedInk: '#f6f4fa' },
    }

    for (const mode of ['dark', 'light']) {
      await chooseMode(window, document, 'shell', mode)
      for (const place of ['shell', 'paper']) {
        const label = `${mode}/${place}`
        const group = document.querySelector(`[data-testid="theme-control-${place}"] [role="radiogroup"]`)
        assert.ok(group, `${place} theme control`)
        const groupStyles = computed(group)
        const surface = computedColor(groupStyles, 'backgroundColor', `${label} surface`)
        assert.ok(sameColor(surface, expectations[mode].surface), `${label} surface ${surface} must be ${expectations[mode].surface}`)
        const radios = Array.from(group.querySelectorAll('[role="radio"]'))
        const selected = radios.find(radio => radio.getAttribute('aria-checked') === 'true')
        const unselected = radios.find(radio => radio.getAttribute('aria-checked') !== 'true')
        assert.ok(selected && unselected, `${place} has selected and unselected choices`)

        // color:inherit is resolved from the real parent style, never from the expectation.
        const text = computedColor(computed(unselected), 'color', `${label} text`, groupStyles)
        assert.ok(sameColor(text, expectations[mode].text), `${label} text ${text} must be ${expectations[mode].text}`)
        assert.ok(contrast(text, surface) >= 4.5, `${label} control text ${text} on ${surface} is ${contrast(text, surface).toFixed(2)}:1`)

        const selectedStyles = computed(selected)
        const selectedBg = computedColor(selectedStyles, 'backgroundColor', `${label} selected background`)
        const selectedInk = computedColor(selectedStyles, 'color', `${label} selected ink`, selectedStyles)
        assert.ok(sameColor(selectedBg, expectations[mode].selectedBg), `${label} selected background ${selectedBg} must be ${expectations[mode].selectedBg}`)
        assert.ok(sameColor(selectedInk, expectations[mode].selectedInk), `${label} selected ink ${selectedInk} must be ${expectations[mode].selectedInk}`)
        assert.ok(contrast(selectedBg, surface) >= 3, `${label} selected indicator ${selectedBg} on ${surface} is ${contrast(selectedBg, surface).toFixed(2)}:1`)
        assert.ok(contrast(selectedInk, selectedBg) >= 4.5, `${label} selected text ${selectedInk} on ${selectedBg} is ${contrast(selectedInk, selectedBg).toFixed(2)}:1`)

        unselected.classList.add('Mui-focusVisible')
        const unselectedStyles = computed(unselected)
        const ring = computedColor(unselectedStyles, 'outlineColor', `${label} ring`)
        assert.notEqual(unselectedStyles.outlineStyle, 'none', `${label} control ring is visible`)
        assert.ok(unselectedStyles.outlineStyle && unselectedStyles.outlineStyle !== '', `${label} control has an outline style`)
        assert.ok(contrast(ring, surface) >= 3, `${label} control ring ${ring} on ${surface} is ${contrast(ring, surface).toFixed(2)}:1`)
        assert.ok(sameColor(ring, expectations[mode].ring), `${label} ring ${ring} uses this control's surface token ${expectations[mode].ring}`)
        unselected.classList.remove('Mui-focusVisible')
      }
    }
  } finally {
    unmount?.()
    window.close()
  }
})

test('native colorScheme inline style tracks the effective MUI mode after switches and system OS changes', async () => {
  const { window, document, unmount, setSystemPrefersDark } = await setup({ prefersDark: false })
  try {
    const root = document.documentElement
    const read = () => ({
      attr: root.hasAttribute('data-dark') ? 'dark' : root.hasAttribute('data-light') ? 'light' : 'none',
      inline: root.style.colorScheme,
    })

    // Initial: no explicit choice, OS light.
    assert.deepEqual(read(), { attr: 'light', inline: 'light' })

    // Click dark from light.
    await chooseMode(window, document, 'shell', 'dark')
    assert.deepEqual(read(), { attr: 'dark', inline: 'dark' })

    // Click light from dark.
    await chooseMode(window, document, 'shell', 'light')
    assert.deepEqual(read(), { attr: 'light', inline: 'light' })

    // Explicit system follows OS changes and keeps native style in sync.
    await chooseMode(window, document, 'shell', 'system')
    assert.deepEqual(read(), { attr: 'light', inline: 'light' })
    setSystemPrefersDark(true)
    await shellDelay(window)
    assert.deepEqual(read(), { attr: 'dark', inline: 'dark' })
    setSystemPrefersDark(false)
    await shellDelay(window)
    assert.deepEqual(read(), { attr: 'light', inline: 'light' })
  } finally {
    unmount?.()
    window.close()
  }
})

test('theme radios are icon-only with Hebrew state names, titles, and persistence', async () => {
  const { window, document, unmount } = await setup({ cookie: 'tdspace-theme=system', storage: 'system' })
  try {
    const radios = Array.from(document.querySelectorAll('[data-testid="theme-control-shell"] [role="radio"]'))
    assert.equal(radios.length, 3)
    const labels = { system: 'לפי המכשיר', light: 'בהיר', dark: 'כהה' }
    for (const radio of radios) {
      const mode = radio.getAttribute('data-theme-mode')
      assert.ok(mode && labels[mode], `known mode ${mode}`)
      assert.equal(radio.textContent, '', `${mode} has no visible text`)
      assert.equal(radio.querySelector('span'), null, `${mode} has no label span`)
      assert.equal(radio.getAttribute('title'), labels[mode], `${mode} title`)
      assert.equal(radio.getAttribute('aria-checked') === 'true', mode === 'system', `${mode} checked`)
      assert.equal(radio.getAttribute('aria-label'), `${labels[mode]}${mode === 'system' ? ', נבחר' : ', לא נבחר'}`)
    }

    await chooseMode(window, document, 'shell', 'light')
    for (const radio of radios) {
      const mode = radio.getAttribute('data-theme-mode')
      const selected = mode === 'light'
      assert.equal(radio.getAttribute('aria-checked') === 'true', selected)
      assert.equal(radio.getAttribute('aria-label'), `${labels[mode]}${selected ? ', נבחר' : ', לא נבחר'}`)
      assert.equal(radio.textContent, '')
    }
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), 'light')
    assert.match(document.cookie, /(?:^|;\s*)tdspace-theme=light(?:;|$)/)

    await chooseMode(window, document, 'shell', 'dark')
    const dark = radios.find(r => r.getAttribute('data-theme-mode') === 'dark')
    assert.equal(dark?.getAttribute('aria-label'), 'כהה, נבחר')
    assert.equal(window.localStorage.getItem('tdspace-preview-theme'), 'dark')
    assert.match(document.cookie, /(?:^|;\s*)tdspace-theme=dark(?:;|$)/)
  } finally {
    unmount?.()
    window.close()
  }
})


test('selected lesson text and focus remain readable on light and dark surfaces', async () => {
  for (const mode of ['light', 'dark']) {
    const { window, document, unmount } = await setup({ cookie: `tdspace-theme=${mode}`, storage: mode })
    try {
      const row = document.querySelector('[data-testid="selected-lesson"]')
      const styles = window.getComputedStyle(row)
      const surface = computedColor(styles, 'backgroundColor', `${mode} selected surface`)
      const hover = computedColor(window.getComputedStyle(document.querySelector('[data-testid="selected-hover-surface"]')), 'backgroundColor', `${mode} selected hover`)
      for (const part of ['title', 'duration']) {
        const el = document.querySelector(`[data-testid="selected-lesson-${part}"]`)
        const text = computedColor(window.getComputedStyle(el), 'color', `${mode} selected ${part}`, styles)
        assert.ok(contrast(text, surface) >= 4.5, `${mode} selected ${part} on ${surface}: ${contrast(text, surface).toFixed(2)}:1`)
        assert.ok(contrast(text, hover) >= 4.5, `${mode} selected hover ${part}: ${contrast(text, hover).toFixed(2)}:1`)
      }
      row.classList.add('Mui-focusVisible')
      const focus = computedColor(window.getComputedStyle(row), 'outlineColor', `${mode} selected focus`)
      assert.ok(contrast(focus, surface) >= 3, `${mode} selected focus: ${contrast(focus, surface).toFixed(2)}:1`)
      row.classList.remove('Mui-focusVisible')
    } finally {
      unmount?.()
      window.close()
    }
  }
})

test('dark tooltip text meets AA without a contrast-reducing fade', async () => {
  const { window, document, unmount } = await setup({ cookie: 'tdspace-theme=dark', storage: 'dark' })
  try {
    const tooltip = document.querySelector('.MuiTooltip-tooltip')
    assert.ok(tooltip, 'MUI tooltip rendered')
    const styles = window.getComputedStyle(tooltip)
    assert.equal(styles.transition, 'none', 'dark tooltip must appear without an opacity fade')
    const foreground = resolveColor(styles, styles.color)
    const background = resolveColor(styles, styles.backgroundColor)
    assert.ok(contrast(foreground, background) >= 4.5, `${foreground} on ${background}`)
  } finally { await unmount() }
})
