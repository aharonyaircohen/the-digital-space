import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
const require = createRequire(import.meta.url)
const { captureReadyInPage, waitForCaptureReady } = require('../ops/qa/visual-baseline.cjs')

function control({ type = 'button', attrs = {}, disabled = false, hidden = false, classes = [] } = {}) {
  return {
    type, disabled,
    getAttribute: (key) => attrs[key] ?? null,
    hasAttribute: (key) => key in attrs,
    getClientRects: () => hidden ? [] : [{}],
    matches: (selector) => selector === ':disabled' && disabled,
    classList: { contains: (name) => classes.includes(name) },
  }
}

function ready({ theme = 'light', attrs = { 'data-light': '' }, fonts = 'loaded', controls = [] } = {}) {
  const document = {
    documentElement: { hasAttribute: (key) => key in attrs, getAttribute: (key) => attrs[key] ?? null },
    fonts: { status: fonts },
    querySelector: () => controls.find(el => el.getAttribute('aria-label') === 'ערכת צבעים' && el.getAttribute('aria-haspopup') === 'menu') || null,
    querySelectorAll: (selector) => selector === '[data-theme-mode]'
      ? controls.filter((el) => el.hasAttribute('data-theme-mode')) : controls,
  }
  return vm.runInNewContext(`(${captureReadyInPage.toString()})(${JSON.stringify(theme)})`, {
    document, window: { matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ visibility: 'visible' }) },
  })
}

test('readiness requires explicit requested theme and loaded fonts even without controls', () => {
  assert.equal(ready(), true)
  assert.equal(ready({ theme: 'dark', attrs: { 'data-dark': '' } }), true)
  assert.equal(ready({ theme: 'dark', attrs: { 'data-theme': 'dark' } }), true)
  assert.equal(ready({ attrs: { 'data-theme': 'auto' } }), true)
  assert.equal(ready({ attrs: { 'data-theme': 'system' } }), true)
  assert.equal(ready({ theme: 'dark', attrs: { 'data-theme': 'auto' } }), false)
  for (const attrs of [{},
    { 'data-dark': '' }, { 'data-light': '', 'data-dark': '', 'data-theme': 'light' }]) {
    assert.equal(ready({ attrs }), false)
  }
  assert.equal(ready({ fonts: 'loading' }), false)
})

test('visible submit and theme controls must be enabled and match the requested choice', () => {
  assert.equal(ready({ controls: [control({ type: 'submit' })] }), true)
  for (const options of [{ type: 'submit', disabled: true }, { type: 'image', disabled: true },
    { type: 'submit', attrs: { 'aria-disabled': 'true' } },
    { attrs: { 'data-theme-mode': 'light', 'aria-checked': 'true' }, disabled: true },
    { attrs: { 'data-theme-mode': 'system', 'aria-checked': 'true' } },
    { attrs: { 'data-theme-mode': 'light', 'aria-checked': 'false' } }]) {
    assert.equal(ready({ controls: [control(options)] }), false)
  }
  assert.equal(ready({ controls: [control({ attrs: { 'data-theme-mode': 'light', 'aria-checked': 'true' } })] }), true)
  // Intentional disabled non-submit actions and hidden forms do not block capture.
  assert.equal(ready({ controls: [control({ disabled: true }), control({ type: 'submit', disabled: true, hidden: true })] }), true)
})

test('busy and loading signals block independently of disabled state', () => {
  for (const options of [{ attrs: { 'aria-busy': 'true' } }, { attrs: { 'data-loading': 'true' } },
    { classes: ['Mui-loading'] }, { classes: ['MuiButton-loading'] }]) {
    assert.equal(ready({ controls: [control(options)] }), false)
  }
  assert.equal(ready({ controls: [control({ attrs: { 'aria-busy': 'false', 'data-loading': 'false' } })] }), true)
})

test('invalid readiness deadlines cannot disable or extend the bound', async () => {
  const page = { waitForFunction: () => assert.fail('invalid deadline must fail before browser evaluation') }
  for (const timeout of [0, -1, Infinity, NaN, 15001]) {
    await assert.rejects(waitForCaptureReady(page, 'light', timeout), { code: 'readiness-timeout' })
  }
})

test('shared header theme trigger blocks capture until hydrated', () => {
  const attrs = {'aria-label': 'ערכת צבעים', 'aria-haspopup': 'menu', 'aria-expanded': 'false'}
  assert.equal(ready({controls: [control({attrs, disabled: true})]}), false)
  assert.equal(ready({controls: [control({attrs, disabled: false})]}), true)
})
