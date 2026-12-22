import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {createRequire} from 'node:module'
const {prepareInstallPrompt} = createRequire(import.meta.url)('../ops/qa/pwa-readiness.cjs')

test('readiness ignores the recorder and marks only an attached application listener', async () => {
  let init
  await prepareInstallPrompt({addInitScript: async fn => {init = fn}, route: async () => {}})
  const window = new EventTarget()
  const original = window.addEventListener
  vm.runInNewContext(`(${init})()`, {window, performance})
  assert.equal(window.__pwaListenerReady, false)
  window.addEventListener('appinstalled', () => {})
  assert.equal(window.__pwaListenerReady, false)
  window.addEventListener('beforeinstallprompt', () => {})
  assert.equal(window.__pwaListenerReady, true)
  assert.equal(window.addEventListener, original)
  assert.equal(window.__realInstallEvent, false)
  window.dispatchEvent(new Event('beforeinstallprompt'))
  assert.equal(window.__realInstallEvent, true)
})

test('manifest forwarding waits for listener readiness on every document', async () => {
  let handler
  await prepareInstallPrompt({addInitScript: async () => {}, route: async (pattern, fn) => {
    assert.equal(pattern, '**/manifest.webmanifest')
    handler = fn
  }})
  for (let document = 0; document < 3; document++) {
    let ready, forwarded = false
    const waiting = new Promise(resolve => {ready = resolve})
    const page = {waitForFunction: async predicate => {
      assert.equal(vm.runInNewContext(`(${predicate})()`, {window: {__pwaListenerReady: false}}), false)
      assert.equal(vm.runInNewContext(`(${predicate})()`, {window: {__pwaListenerReady: true}}), true)
      await waiting
    }}
    const work = handler({request: () => ({frame: () => ({page: () => page})}), continue: async () => {forwarded = true}})
    await Promise.resolve()
    assert.equal(forwarded, false)
    ready()
    await work
    assert.equal(forwarded, true)
  }
})
