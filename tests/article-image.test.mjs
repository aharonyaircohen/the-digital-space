import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'
const require = createRequire(import.meta.url)
const window = new Window({url: 'http://localhost', settings: {enableImageFileLoading: false, handleDisabledFileLoadingAsSuccess: true}})
globalThis.window = window
globalThis.document = window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = require('react')
const {createRoot} = require('react-dom/client')
const {act} = React
const built = await require('esbuild').build({entryPoints: ['site/article-image.tsx'], bundle: true, write: false,
  platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', logLevel: 'silent'})
const mod = {exports: {}}
new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
const {ArticleImage} = mod.exports

// happy-dom does not decode images. Pin intrinsic metrics so each failure path is
// exercised deliberately instead of relying on browser defaults.
let imageMetrics = {complete: false, naturalWidth: 0}
const nativeCreateElement = document.createElement.bind(document)
document.createElement = (tag, ...args) => {
  const element = nativeCreateElement(tag, ...args)
  if (String(tag).toLowerCase() === 'img') {
    Object.defineProperty(element, 'complete', {configurable: true, get: () => imageMetrics.complete})
    Object.defineProperty(element, 'naturalWidth', {configurable: true, get: () => imageMetrics.naturalWidth})
  }
  return element
}
const metrics = value => { imageMetrics = value }
async function mount(src, variant = 'hero', alt) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => root.render(React.createElement(ArticleImage, {src, variant, alt})))
  return {container, root, frame: () => container.querySelector('.article-image'),
    img: () => container.querySelector('img')}
}
async function fire(img, type) {
  await act(async () => { img.dispatchEvent(new window.Event(type, {bubbles: true})) })
}
async function replace(view, src, variant) {
  await act(async () => { view.root.render(React.createElement(ArticleImage, {src, variant})) })
}
async function unmount({root, container}) {
  await act(async () => root.unmount())
  container.remove()
}
function assertFallback(frame, variant, label) {
  assert.equal(frame.dataset.imageState, 'error', label)
  assert.equal(frame.className, `article-image article-image-${variant}`, label)
  assert.equal(frame.querySelector('img'), null, label)
  assert.equal(frame.querySelector('svg').getAttribute('aria-hidden'), 'true', label)
  assert.equal(frame.textContent, '', 'No new fallback copy')
}

for (const variant of ['compact', 'hero']) test(`${variant} image error uses shared motif and changed URL recovers`, async () => {
  metrics({complete: false, naturalWidth: 0})
  const view = await mount('/old.png', variant)
  assert.equal(view.img().getAttribute('alt'), '')
  await fire(view.img(), 'error')
  assertFallback(view.frame(), variant, variant + ' error')
  metrics({complete: true, naturalWidth: 800})
  await replace(view, '/replacement.png', variant)
  assert.equal(view.img().getAttribute('src'), '/replacement.png')
  await fire(view.img(), 'load')
  assert.equal(view.frame().dataset.imageState, 'ready')
  assert.equal(view.frame().querySelector('svg'), null)
  await unmount(view)
})

test('a load event with zero natural width uses the fallback', async () => {
  metrics({complete: false, naturalWidth: 0})
  const view = await mount('/zero-width.png')
  assert.equal(view.frame().dataset.imageState, 'ready')
  metrics({complete: true, naturalWidth: 0})
  await fire(view.img(), 'load')
  assertFallback(view.frame(), 'hero', 'zero-width load')
  await unmount(view)
})

test('a cached completed broken image falls back without any event', async () => {
  metrics({complete: true, naturalWidth: 0})
  const view = await mount('/cached-missing.png')
  assertFallback(view.frame(), 'hero', 'cached error')
  await unmount(view)
})

test('a healthy completed image stays ready and keeps its alt', async () => {
  metrics({complete: true, naturalWidth: 1280})
  const view = await mount('/healthy.png', 'hero', 'Scientific figure')
  assert.equal(view.frame().dataset.imageState, 'ready')
  assert.equal(view.img().getAttribute('src'), '/healthy.png')
  assert.equal(view.img().getAttribute('alt'), 'Scientific figure')
  assert.equal(view.frame().querySelector('svg'), null)
  await fire(view.img(), 'load')
  assert.equal(view.frame().dataset.imageState, 'ready')
  await unmount(view)
})

test('replacing a cached broken source remounts a healthy image', async () => {
  metrics({complete: true, naturalWidth: 0})
  const view = await mount('/gone.png')
  assertFallback(view.frame(), 'hero', 'cached error before replacement')
  metrics({complete: true, naturalWidth: 960})
  await replace(view, '/replacement.png', 'hero')
  assert.equal(view.img().getAttribute('src'), '/replacement.png')
  assert.equal(view.frame().dataset.imageState, 'ready')
  assert.equal(view.frame().querySelector('svg'), null)
  await unmount(view)
})

test('the hero fallback keeps the 16:9 paper frame and contain fit', () => {
  const css = readFileSync(new URL('../site/article-image.css', import.meta.url), 'utf8')
  assert.match(css, /\.article-image-hero\{[^}]*aspect-ratio:16\/9/)
  assert.match(css, /\.article-image-hero img\{[^}]*object-fit:contain/)
})

for (const src of ['', '   ']) test('blank compact source has a decorative placeholder without an img: '+JSON.stringify(src), async () => {
  const view = await mount(src, 'compact')
  assertFallback(view.frame(), 'compact', 'absent source')
  metrics({complete: true, naturalWidth: 960})
  await replace(view, '/replacement.png', 'compact')
  assert.equal(view.img().getAttribute('src'), '/replacement.png')
  assert.equal(view.frame().dataset.imageState, 'ready')
  await unmount(view)
})
