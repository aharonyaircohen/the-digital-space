import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { Window } from 'happy-dom'

const require = createRequire(import.meta.url)
const { build } = require('esbuild')

test('actual continue variants preserve images, replace failures and recover on source changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'resume-thumbnail-'))
  const outfile = join(dir, 'fixture.mjs')
  await build({ entryPoints: [new URL('./resume-thumbnail-fixture.tsx', import.meta.url).pathname], outfile,
    bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic',
    alias: { 'next/navigation': new URL('./next-navigation-mock.mjs', import.meta.url).pathname },
    define: { 'process.env.NODE_ENV': '"test"' }, logLevel: 'silent' })
  const window = new Window({ url: 'https://fixture.invalid', width: 390 })
  // happy-dom has no image decoder and reports new images as complete with zero width.
  // Model pending requests here; real completed-image behavior is covered by browser SSR QA.
  Object.defineProperty(window.HTMLImageElement.prototype, 'complete', { configurable: true, get: () => false })
  const previous = new Map()
  for (const key of ['window', 'document', 'HTMLElement', 'Node', 'Element', 'Document', 'DocumentFragment', 'MutationObserver']) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === 'window' ? window : window[key] })
  }
  const fixture = await import(pathToFileURL(outfile))
  const container = window.document.createElement('main')
  window.document.body.append(container)
  const app = fixture.mount(container)
  const settle = () => new Promise(resolve => setTimeout(resolve, 30))
  try {
    app.render('M7lc1UVf-VE')
    for (const [variant, width] of [['card', 160], ['hint', 72], ['row', 80]]) {
      const image = container.querySelector(`[data-variant=${variant}] img`)
      assert.ok(image)
      assert.equal(image.getAttribute('src'), 'https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg')
      assert.equal(image.getAttribute('alt'), '')
      assert.equal(image.getAttribute('width'), String(width))
      assert.equal(image.getAttribute('loading'), 'lazy')
      assert.equal(image.getAttribute('decoding'), 'async')
      image.dispatchEvent(new window.Event('load'))
      await settle()
      assert.ok(image.isConnected, 'successful image stays visible')
      image.dispatchEvent(new window.Event('error'))
      await settle()
      assert.ok(!container.querySelector(`[data-variant=${variant}] img`), `${variant}: failed image is removed`)
      assert.ok(container.querySelector(`[data-variant=${variant}] [aria-hidden=true]`), 'decorative fallback')
    }
    app.render('M7lc1UVf-VE')
    assert.equal(container.querySelectorAll('img').length, 0, 'same failed source does not loop retries')
    container.querySelector('button').click()
    assert.equal(app.opened(), 1, 'failure does not break the continue action')
    assert.match(container.textContent, /0:12/)
    app.render('dQw4w9WgXcQ')
    assert.equal(container.querySelectorAll('img').length, 3, 'new source retries after failure')
    assert.ok([...container.querySelectorAll('img')].every(img => img.src.includes('dQw4w9WgXcQ')))
    const oldImage = container.querySelector('img')
    app.render('M7lc1UVf-VE')
    oldImage.dispatchEvent(new window.Event('error'))
    await settle()
    assert.equal(container.querySelectorAll('img').length, 3, 'A → B → A resets state; stale errors cannot hide the new image')
    for (const id of [undefined, null, '', 'short', '../bad-id!!']) {
      app.render(id)
      assert.equal(container.querySelectorAll('img').length, 0, 'invalid IDs never make an image request')
      assert.equal(container.querySelectorAll('button').length, 1)
    }
    app.render('M7lc1UVf-VE')
    assert.equal(container.querySelectorAll('img').length, 3, 'returning from an invalid source retries')
  } finally {
    app.unmount()
    await window.happyDOM.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
