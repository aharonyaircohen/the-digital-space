import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Window } from 'happy-dom'
import { avatarInitials, breakpointDismissalFocusTarget, displayName, isCurrentCourse, isCurrentCoursesHome, learnerBrandId, learnerDesktopCoursesId, moveFocusAfterBreakpointDismissal } from '../app/(learner)/_components/learner-nav-identity.ts'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const routeEvent = '__u2_route_change'
const navSource = readFileSync(new URL('../app/(learner)/_components/mobile-learner-nav.tsx', import.meta.url), 'utf8')

test('the mobile nav scroll container pads all sides for the focus ring', () => {
  const start = navSource.indexOf('<Stack component="nav"')
  assert.ok(start >= 0, 'nav scroll Stack is present')
  const sxStart = navSource.indexOf('sx={{', start)
  const sxEnd = navSource.indexOf('}}>', sxStart)
  const sx = navSource.slice(sxStart, sxEnd)
  assert.match(sx, /overflowY:\s*'auto'/, 'nav is the scroll container')
  const padding = sx.match(/\bp:\s*(?:'(\d+(?:\.\d+)?)px'|(\d+(?:\.\d+)?))/)
  assert.ok(padding, 'nav sx declares padding on every side')
  // MUI's default spacing unit is 8px; an explicit px value is used as-is.
  const px = padding[1] ? Number(padding[1]) : Number(padding[2]) * 8
  assert.ok(px >= 6, `nav padding must clear the 3px outline + 3px offset, got ${px}px`)
})

test('the nav reserves block scroll space so Tab-scrolled rings stay inside the clip', () => {
  const start = navSource.indexOf('<Stack component="nav"')
  assert.ok(start >= 0, 'nav scroll Stack is present')
  const sxStart = navSource.indexOf('sx={{', start)
  const sxEnd = navSource.indexOf('}}>', sxStart)
  const sx = navSource.slice(sxStart, sxEnd)
  for (const property of ['scrollPaddingBlock', 'scrollMarginBlock']) {
    const match = sx.match(new RegExp(`${property}:\\s*(?:'(\\d+(?:\\.\\d+)?)px'|(\\d+(?:\\.\\d+)?))`))
    assert.ok(match, `nav sx declares ${property}`)
    // MUI's default spacing unit is 8px; an explicit px value is used as-is.
    const px = match[1] ? Number(match[1]) : Number(match[2]) * 8
    assert.ok(px >= 8, `${property} must clear the 3px outline + 3px offset with margin, got ${px}px`)
  }
})

test('displayName uses the trimmed name when present', () => {
  assert.equal(displayName({ name: '  אהרן כהן  ', email: 'learner@example.com' }), 'אהרן כהן')
  assert.equal(displayName({ name: '  milga  ', email: 'learner@example.com' }), 'milga')
})

test('displayName falls back to the email local part', () => {
  assert.equal(displayName({ name: '   ', email: ' learner@example.com ' }), 'learner')
  assert.equal(displayName({ email: 'ron.coen@gmail.com' }), 'ron.coen')
  assert.equal(displayName({ name: null, email: 'example@sample.test' }), 'example')
})

test('displayName handles missing local parts and empty input', () => {
  assert.equal(displayName({ name: '', email: '@example.com' }), '@example.com')
  assert.equal(displayName({ email: 'example.com' }), 'example.com')
  assert.equal(displayName({}), '')
  assert.equal(displayName({ name: '  ', email: '  ' }), '')
})

test('avatarInitials takes the first code point of the display name', () => {
  assert.equal(avatarInitials({ name: 'אהרן כהן' }), 'א')
  assert.equal(avatarInitials({ name: 'milga' }), 'M')
  assert.equal(avatarInitials({ email: 'ron.coen@gmail.com' }), 'R')
  assert.equal(avatarInitials({}), '?')
})

test('isCurrentCourse matches only the course page and its lessons', () => {
  assert.equal(isCurrentCourse('/learn/5', 5), true)
  assert.equal(isCurrentCourse('/learn/5/12', 5), true)
  assert.equal(isCurrentCourse('/learn/52', 5), false)
  assert.equal(isCurrentCourse('/learn', 5), false)
  assert.equal(isCurrentCourse('/learn/preview', 5), false)
  assert.equal(isCurrentCourse('/learn/1', 12), false)
})

test('isCurrentCoursesHome is exact', () => {
  assert.equal(isCurrentCoursesHome('/learn'), true)
  assert.equal(isCurrentCoursesHome('/learn/5'), false)
  assert.equal(isCurrentCoursesHome('/learn/preview'), false)
})

function fakeFocusRoot(ids) {
  const focused = []
  const elements = new Map(ids.map(id => [id, { focus() { focused.push(id) } }]))
  return { focused, getElementById: id => elements.get(id) ?? null }
}

test('breakpoint dismissal prefers the desktop courses link', () => {
  const root = fakeFocusRoot([learnerDesktopCoursesId, learnerBrandId])
  assert.equal(breakpointDismissalFocusTarget(root), root.getElementById(learnerDesktopCoursesId))
  moveFocusAfterBreakpointDismissal(root)
  assert.deepEqual(root.focused, [learnerDesktopCoursesId])
})

test('breakpoint dismissal falls back to the brand link', () => {
  const root = fakeFocusRoot([learnerBrandId])
  assert.equal(breakpointDismissalFocusTarget(root), root.getElementById(learnerBrandId))
  moveFocusAfterBreakpointDismissal(root)
  assert.deepEqual(root.focused, [learnerBrandId])
})

test('breakpoint dismissal without focus targets does nothing', () => {
  const root = fakeFocusRoot([])
  assert.equal(breakpointDismissalFocusTarget(root), null)
  moveFocusAfterBreakpointDismissal(root)
  assert.deepEqual(root.focused, [])
})

async function waitFor(window, predicate, message) {
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise(resolve => window.setTimeout(resolve, 20))
  }
  assert.fail(message)
}

async function setupNav({ pathname = '/learn', search = '', matchMediaWidth } = {}) {
  const outdir = await mkdtemp(join(tmpdir(), 'u2-mobile-nav-'))
  const outfile = join(outdir, 'fixture.mjs')
  await esbuild.build({
    absWorkingDir: repoRoot,
    entryPoints: [join(repoRoot, 'tests/learner-theme-nav-fixture.tsx')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    sourcemap: false,
    alias: {
      'next/navigation': join(repoRoot, 'tests/next-navigation-mock.mjs'),
      'next/link': join(repoRoot, 'tests/next-navigation-mock.mjs'),
    },
    define: { 'process.env.NODE_ENV': '"test"' },
    logLevel: 'silent',
  })

  const url = `https://test.example.invalid${pathname}${search ? `?${search}` : ''}`
  const window = new Window({ url, width: typeof matchMediaWidth === 'number' ? matchMediaWidth : 390, height: 844 })
  const { document } = window
  document.documentElement.lang = 'he'
  document.documentElement.dir = 'rtl'
  const mountNode = document.createElement('div')
  document.body.append(mountNode)

  globalThis.__U2_PATHNAME = pathname
  globalThis.__U2_SEARCH_PARAMS = search
  const globals = {
    window, document,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLInputElement: window.HTMLInputElement,
    Node: window.Node,
    Element: window.Element,
    Document: window.Document,
    DocumentFragment: window.DocumentFragment,
    CSSStyleSheet: window.CSSStyleSheet,
    getComputedStyle: (el, pseudo) => window.getComputedStyle(el, pseudo),
    requestAnimationFrame: cb => window.setTimeout(cb, 0),
    cancelAnimationFrame: id => window.clearTimeout(id),
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const media = typeof matchMediaWidth === 'number' ? installNativeLikeMatchMedia(window, matchMediaWidth) : null

  const { mount, unmount, learnerMobileNavTriggerId } = await import(pathToFileURL(outfile).href)
  mount(mountNode)
  await waitFor(window, () => {
    const current = document.getElementById(learnerMobileNavTriggerId)
    return current?.tagName === 'BUTTON' && !document.querySelector('a[aria-label="תפריט ניווט"][href="/learn"]')
  }, 'mobile nav trigger hydrates')
  const trigger = document.getElementById(learnerMobileNavTriggerId)

  async function navigate(nextPathname, nextSearch = '') {
    globalThis.__U2_PATHNAME = nextPathname
    globalThis.__U2_SEARCH_PARAMS = nextSearch
    window.dispatchEvent(new window.Event(routeEvent))
    await new Promise(resolve => window.setTimeout(resolve, 30))
  }

  // App Router navigation replaces the per-page SiteHeader, so simulate the remount.
  async function remount(nextPathname, nextSearch = '') {
    globalThis.__U2_PATHNAME = nextPathname
    globalThis.__U2_SEARCH_PARAMS = nextSearch
    unmount()
    mount(mountNode)
    await waitFor(window, () => {
      const current = document.getElementById(learnerMobileNavTriggerId)
      return current?.tagName === 'BUTTON' && !document.querySelector('a[aria-label="תפריט ניווט"][href="/learn"]')
    }, 'mobile nav trigger hydrates after remount')
  }

  async function teardown() {
    try {
      unmount()
    } finally {
      delete globalThis.__U2_PATHNAME
      delete globalThis.__U2_SEARCH_PARAMS
      window.close()
    }
  }

  return { window, document, trigger, triggerId: learnerMobileNavTriggerId, navigate, remount, teardown, media }
}

function drawer(document) {
  return document.getElementById('learner-mobile-nav')
}

async function openDrawer({ window, document, trigger }) {
  trigger.click()
  await waitFor(window, () => drawer(document), 'drawer opens')
  await waitFor(window, () => document.activeElement?.getAttribute('aria-label') === 'סגירת תפריט', 'close button receives focus')
}

function installNativeLikeMatchMedia(window, initialWidth) {
  let width = initialWidth
  const listenersByQuery = new Map()
  const matchMedia = query => {
    const prefixed = query.startsWith('@media')
    const normalized = query.replace(/^@media( ?)/m, '')
    const listeners = listenersByQuery.get(normalized) ?? new Set()
    listenersByQuery.set(normalized, listeners)
    const mql = {
      media: query,
      get matches() {
        if (prefixed) return false
        if (normalized === '(min-width:600px)') return width >= 600
        return false
      },
      addEventListener(type, listener) {
        if (type === 'change') listeners.add(listener)
      },
      removeEventListener(type, listener) {
        if (type === 'change') listeners.delete(listener)
      },
      addListener(listener) {
        listeners.add(listener)
      },
      removeListener(listener) {
        listeners.delete(listener)
      },
      dispatchEvent() { return true },
    }
    return mql
  }

  window.matchMedia = matchMedia
  globalThis.matchMedia = matchMedia

  return {
    setWidth(nextWidth) {
      width = nextWidth
      window.innerWidth = nextWidth
      const normalized = '(min-width:600px)'
      const matches = width >= 600
      for (const listener of listenersByQuery.get(normalized) ?? []) {
        listener({ matches, media: normalized })
      }
    },
  }
}

test('mobile nav opens, closes on pathname change, and returns focus', async () => {
  const nav = await setupNav()
  try {
    await openDrawer(nav)
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'true')
    await waitFor(nav.window, () => nav.document.body.style.overflow === 'hidden', 'body scroll locks while open')

    await nav.navigate('/learn/5')
    await waitFor(nav.window, () => !drawer(nav.document), 'drawer closes after pathname change')
    await waitFor(nav.window, () => nav.document.activeElement?.id === nav.triggerId, 'focus returns to the menu trigger')
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'false')
    await waitFor(nav.window, () => nav.document.body.style.overflow !== 'hidden', 'body scroll lock is released')
  } finally {
    await nav.teardown()
  }
})

test('mobile nav returns focus when a pathname change remounts the header', async () => {
  const nav = await setupNav()
  try {
    await openDrawer(nav)
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'true')
    await waitFor(nav.window, () => nav.document.body.style.overflow === 'hidden', 'body scroll locks while open')

    await nav.remount('/learn/1')
    await waitFor(nav.window, () => !drawer(nav.document), 'drawer is gone after the header remounts')
    await waitFor(nav.window, () => nav.document.activeElement?.id === nav.triggerId, 'focus returns to the remounted menu trigger')
    const remountedTrigger = nav.document.getElementById(nav.triggerId)
    assert.equal(remountedTrigger.getAttribute('aria-expanded'), 'false')
    await waitFor(nav.window, () => nav.document.body.style.overflow !== 'hidden', 'body scroll lock is released')
  } finally {
    await nav.teardown()
  }
})

test('mobile nav closes when only the lesson query changes', async () => {
  const nav = await setupNav({ pathname: '/learn/5', search: 'lesson=1' })
  try {
    await openDrawer(nav)
    await nav.navigate('/learn/5', 'lesson=2')
    await waitFor(nav.window, () => !drawer(nav.document), 'drawer closes after ?lesson= change')
    await waitFor(nav.window, () => nav.document.activeElement?.id === nav.triggerId, 'focus returns to the menu trigger')
  } finally {
    await nav.teardown()
  }
})

test('Escape closes the drawer and returns focus to the menu trigger', async () => {
  const nav = await setupNav()
  try {
    await openDrawer(nav)
    const target = nav.document.activeElement ?? nav.document.body
    target.dispatchEvent(new nav.window.KeyboardEvent('keydown', {
      key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true,
    }))
    await waitFor(nav.window, () => !drawer(nav.document), 'drawer closes on Escape')
    await waitFor(nav.window, () => nav.document.activeElement?.id === nav.triggerId, 'focus returns to the menu trigger')
  } finally {
    await nav.teardown()
  }
})

test('the close button dismisses the drawer and returns focus', async () => {
  const nav = await setupNav()
  try {
    await openDrawer(nav)
    nav.document.querySelector('[aria-label="סגירת תפריט"]').click()
    await waitFor(nav.window, () => !drawer(nav.document), 'drawer closes from the close button')
    await waitFor(nav.window, () => nav.document.activeElement?.id === nav.triggerId, 'focus returns to the menu trigger')
  } finally {
    await nav.teardown()
  }
})

test('mobile nav closes on desktop resize and stays closed when returning to mobile', async () => {
  const nav = await setupNav({ matchMediaWidth: 390 })
  try {
    await openDrawer(nav)
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'true')

    nav.media.setWidth(800)
    await waitFor(nav.window, () => !drawer(nav.document), 'drawer closes after resize to desktop')
    await waitFor(nav.window, () => nav.trigger.getAttribute('aria-expanded') === 'false', 'trigger reports closed after desktop resize')

    nav.media.setWidth(390)
    await new Promise(resolve => nav.window.setTimeout(resolve, 60))
    assert.equal(drawer(nav.document), null, 'drawer does not reopen after returning to mobile')
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'false', 'trigger remains closed after returning to mobile')
  } finally {
    await nav.teardown()
  }
})
