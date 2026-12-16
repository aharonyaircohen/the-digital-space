import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Window } from 'happy-dom'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')
const q2c = require('../ops/qa/q2-menu-focus.cjs')
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const mockNav = join(repoRoot, 'tests/next-navigation-mock.mjs')
const source = relative => readFileSync(new URL('../' + relative, import.meta.url), 'utf8')

async function settle(window, ms = 30) {
  await new Promise(resolve => window.setTimeout(resolve, ms))
}

async function waitFor(window, predicate, message) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    if (predicate()) return
    await settle(window, 10)
  }
  assert.fail(`timeout: ${message}`)
}

// Renders the real shared header and theme provider.
async function setupLandingNav() {
  const outdir = await mkdtemp(join(tmpdir(), 'q2c-landing-nav-'))
  const outfile = join(outdir, 'fixture.mjs')
  await esbuild.build({
    absWorkingDir: repoRoot,
    entryPoints: [join(repoRoot, 'tests/q2-c-landing-nav-fixture.tsx')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    sourcemap: false,
    alias: { 'next/navigation': mockNav, 'next/link': mockNav },
    define: { 'process.env.NODE_ENV': '"test"' },
    logLevel: 'silent',
  })

  const window = new Window({ url: 'https://test.example.invalid/courses/masa-banishima', width: 390, height: 844 })
  const { document } = window
  document.documentElement.lang = 'he'
  document.documentElement.dir = 'rtl'
  window.matchMedia = (query) => {
    const mql = {
      media: query,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent() { return true },
    }
    Object.defineProperty(mql, 'matches', {
      get() { return query.includes('max-width: 1000px') },
      configurable: true,
    })
    return mql
  }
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
    MutationObserver: window.MutationObserver,
    getComputedStyle: (el, pseudo) => window.getComputedStyle(el, pseudo),
    requestAnimationFrame: cb => window.setTimeout(cb, 0),
    cancelAnimationFrame: id => window.clearTimeout(id),
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }

  // Observe focusin registration/cleanup on the real document.
  const focusinHandlers = new Set()
  const addEventListener = document.addEventListener.bind(document)
  const removeEventListener = document.removeEventListener.bind(document)
  Object.defineProperty(document, 'addEventListener', {
    configurable: true, writable: true,
    value: (type, handler, options) => {
      if (type === 'focusin') focusinHandlers.add(handler)
      return addEventListener(type, handler, options)
    },
  })
  Object.defineProperty(document, 'removeEventListener', {
    configurable: true, writable: true,
    value: (type, handler, options) => {
      if (type === 'focusin') focusinHandlers.delete(handler)
      return removeEventListener(type, handler, options)
    },
  })

  const mountNode = document.createElement('div')
  document.body.append(mountNode)
  const outside = document.createElement('button')
  outside.type = 'button'
  outside.id = 'q2c-outside'
  outside.textContent = 'מחוץ לתפריט'
  document.body.append(outside)

  const { mount, unmount } = await import(pathToFileURL(outfile).href)
  mount(mountNode)
  await waitFor(window, () => document.querySelector('button[aria-label="ערכת צבעים"]:not([disabled])'), 'theme trigger hydrates')
  const trigger = document.querySelector('button[aria-label="ערכת צבעים"]')
  const open = async () => {
    trigger.click()
    await waitFor(window, () => document.querySelectorAll('[role="menuitemradio"]').length === 3, 'theme choices open')
  }
  const teardown = async () => {
    try { unmount(); await settle(window) } finally { window.close() }
  }
  return { window, document, trigger, outside, open, teardown }
}

test('shared header has one icon theme trigger, home logo and no choices until clicked', async () => {
  const nav = await setupLandingNav()
  try {
    assert.equal(nav.document.querySelectorAll('button[aria-label="ערכת צבעים"]').length, 1)
    assert.ok(nav.trigger.querySelector('svg[aria-hidden="true"]'))
    assert.equal(nav.trigger.textContent, '')
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'false')
    assert.equal(nav.document.querySelectorAll('[role="menuitemradio"]').length, 0)
    assert.equal(nav.document.querySelector('[data-site-header] a[href="/"]')?.getAttribute('href'), '/')
    await nav.open()
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'true')
    assert.equal(nav.document.querySelector('[role="menuitemradio"][aria-checked="true"]').getAttribute('data-theme-mode'), 'system')
  } finally { await nav.teardown() }
})

test('theme menu persists all three choices, closes and restores trigger focus', async () => {
  const nav = await setupLandingNav()
  try {
    for (const choice of ['dark', 'light', 'system']) {
      await nav.open()
      nav.document.querySelector(`[data-theme-mode="${choice}"]`).click()
      await waitFor(nav.window, () => !nav.document.querySelector('[role="menuitemradio"]'), 'selection closes')
      assert.equal(nav.window.localStorage.getItem('tdspace-preview-theme'), choice)
      assert.ok(nav.document.cookie.includes(`tdspace-theme=${choice}`))
      assert.equal(nav.document.activeElement, nav.trigger)
      await nav.open()
      assert.equal(nav.document.querySelector('[aria-checked="true"]').getAttribute('data-theme-mode'), choice)
      nav.trigger.click()
      await settle(nav.window)
    }
  } finally { await nav.teardown() }
})

test('Escape and Tab close the theme popover and restore focus', async () => {
  const nav = await setupLandingNav()
  try {
    for (const key of ['Escape', 'Tab']) {
      await nav.open()
      nav.document.querySelector('[role="menuitemradio"]').dispatchEvent(new nav.window.KeyboardEvent('keydown', {key, bubbles: true}))
      await waitFor(nav.window, () => !nav.document.querySelector('[role="menuitemradio"]'), `${key} closes`)
      assert.equal(nav.document.activeElement, nav.trigger)
    }
  } finally { await nav.teardown() }
})

test('outside click dismisses the theme popover', async () => {
  const nav = await setupLandingNav()
  try {
    await nav.open()
    await settle(nav.window)
    nav.outside.click()
    await waitFor(nav.window, () => !nav.document.querySelector('[role="menuitemradio"]'), 'outside click closes')
    assert.equal(nav.trigger.getAttribute('aria-expanded'), 'false')
  } finally { await nav.teardown() }
})

// ---- Q2-C QA guard/mode contracts ----

test('Q2-C origin guard accepts only exact staging or http loopback origins', () => {
  const staging = 'https://course-hub-private-preview.onrender.com'
  assert.equal(q2c.Q2C_allowedOrigin(`${staging}/courses/masa-banishima`), staging)
  assert.equal(q2c.Q2C_allowedOrigin('http://localhost:8866'), 'http://localhost:8866')
  assert.equal(q2c.Q2C_allowedOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000')
  assert.equal(q2c.Q2C_allowedOrigin('http://[::1]:3000'), 'http://[::1]:3000')
  for (const bad of [
    'https://gameofcreation.tech',
    'https://other.onrender.com',
    'https://course-hub-private-preview.onrender.com.evil.test',
    'file:///etc/passwd',
    'https://localhost:3000',
    'https://127.0.0.1:3000',
    'http://0.0.0.0:3000',
    'https://0.0.0.0:3000',
    'http://user@localhost:3000',
    'http://user:pass@127.0.0.1:3000',
    'https://user@course-hub-private-preview.onrender.com',
  ]) {
    assert.throws(() => q2c.Q2C_allowedOrigin(bad), /origin|credential/, `refused: ${bad}`)
  }
})

test('Q2-C forbidden course path guard is exact', () => {
  assert.equal(q2c.Q2C_isForbiddenLearnPath('/learn/17530'), true)
  assert.equal(q2c.Q2C_isForbiddenLearnPath('/learn/17532/12'), true)
  assert.equal(q2c.Q2C_isForbiddenLearnPath('/learn/175301'), false)
  assert.equal(q2c.Q2C_isForbiddenLearnPath('/courses/masa-banishima'), false)
})

test('Q2-C refuses prod targets and non-staging origins without opening a context', async () => {
  const records = []
  const common = {
    record: entry => records.push(entry),
    note() {},
    screenshot: async () => '',
    redact: String,
    installNetworkGuard: async () => {},
    browser: { newContext: () => { throw new Error('must not open a context') } },
    outDir: '/unused',
    landingPath: '/courses/masa-banishima',
  }
  await q2c.Q2C_runMenuFocusCase({
    ...common, target: 'staging', baseUrl: 'https://gameofcreation.tech',
  })
  assert.equal(records.length, 1)
  assert.equal(records[0].ok, false)
  assert.match(records[0].detail, /origin/)

  await q2c.Q2C_runMenuFocusCase({
    ...common, target: 'prod', baseUrl: 'https://course-hub-private-preview.onrender.com',
  })
  assert.equal(records.length, 2)
  assert.equal(records[1].ok, true)
  assert.match(records[1].detail, /staging only/)
})

test('Q2-C runner registration is scoped and its isolated path exits before old checks', () => {
  const runner = source('ops/qa/post-deploy-qa.cjs')
  const importAt = runner.indexOf("const { Q2C_runMenuFocusCase } = require('./q2-menu-focus.cjs')")
  const getEnvAt = runner.indexOf('function getEnv(name)')
  assert.ok(importAt >= 0 && importAt < getEnvAt, 'helper imported immediately before getEnv')
  const registrationAt = runner.indexOf('// ----- Q2-C (MODE=menu-focus) scoped registration -----')
  const guardAt = runner.indexOf('const installNetworkGuard = createNetworkGuard(')
  const signedOutAt = runner.indexOf("// ----- Signed-out checks -----")
  const scopeAt = runner.indexOf("const scope = 'signed-out'", signedOutAt)
  const invocationAt = runner.indexOf('// ----- Q2-C (MODE=menu-focus) invocation: before every existing step -----')
  const firstNewContextAt = runner.indexOf('const ctx = await browser.newContext(', scopeAt)
  const healthGetAt = runner.indexOf("ctx.request.get(baseUrl + '/api/health'", scopeAt)
  assert.ok(registrationAt >= 0 && registrationAt < guardAt, 'registration closure precedes the guard')
  assert.ok(invocationAt > scopeAt && invocationAt < firstNewContextAt, 'isolated C invocation is inside signed-out block before first signed-out newContext')
  assert.ok(invocationAt < healthGetAt, 'isolated C invocation is before health GET')
  const scoped = runner.slice(registrationAt, guardAt)
  assert.match(scoped, /let q2cInvoke = null/)
  assert.match(scoped, /if \(!q2cRequested \|\| q2cRequested === 'menu-focus'\)/, 'other modes skip this block')
  const isolated = runner.slice(invocationAt, firstNewContextAt)
  assert.match(isolated, /await browser\.close\(\)/)
  assert.match(isolated, /writeOutputs\(\{[\s\S]*q2Only: 'menu-focus'/)
  assert.match(isolated, /process\.exitCode = \(outputOk && q2cPassed\) \? 0 : 2/)
  assert.match(isolated, /return/)
  assert.match(isolated, /q2cIsolated && target !== 'staging'/)
  assert.doesNotMatch(isolated, /process\.exit\(q2cPassed \? 0 : 2\)/, 'output failure must not exit 0')
})

test('Q2-C helper blocks service workers, off-origin requests, writes and forbidden paths', () => {
  const helper = source('ops/qa/q2-menu-focus.cjs')
  for (const snippet of [
    "serviceWorkers: 'block'",
    'if (url.origin !== allowedOrigin) return route.abort()',
    'if (Q2C_isForbiddenLearnPath(url.pathname)) return route.abort()',
    "if (req.method().toUpperCase() !== 'GET') return route.abort()",
    "'tdspace-preview-theme'",
    '[390, 1280]',
    "['light', 'dark']",
    '-focus-left.png',
    '-desktop.png',
  ]) {
    assert.ok(helper.includes(snippet), `helper contract missing: ${snippet}`)
  }
  assert.match(helper, /finally \{[\s\S]*for \(const ctx of contexts\) await ctx\.close\(\)/, 'contexts close in finally')
  assert.match(helper, /if \(page\) await page\.close\(\)/, 'pages close per case')
  assert.doesNotMatch(helper, /survey-submit|progress-action|playVideo|test-login/)
})

test('README documents the mode and installs the helper modules', () => {
  const readme = source('ops/qa/README.md')
  assert.ok(readme.includes('MODE=menu-focus'))
  assert.ok(readme.includes('Q2_ONLY=menu-focus'))
  assert.ok(readme.includes('cp ops/qa/post-deploy-qa.cjs ops/qa/q2-*.cjs ops/qa/README.md /srv/ops/qa/'))
})
