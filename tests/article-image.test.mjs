import test from 'node:test'
import assert from 'node:assert/strict'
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
for (const variant of ['compact','hero']) test(`${variant} image error uses shared motif and changed URL recovers`, async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => root.render(React.createElement(ArticleImage,{src:'/old.png',variant})))
  assert.equal(container.querySelector('img').getAttribute('alt'),'')
  await act(async () => container.querySelector('img').dispatchEvent(new window.Event('error')))
  assert.equal(container.querySelector('img'),null)
  assert.equal(container.querySelector('.article-image').dataset.imageState,'error')
  assert.equal(container.querySelector('svg').getAttribute('aria-hidden'),'true')
  assert.equal(container.textContent,'','No new fallback copy')
  await act(async () => root.render(React.createElement(ArticleImage,{src:'/replacement.png',variant})))
  assert.equal(container.querySelector('img').getAttribute('src'),'/replacement.png')
  await act(async () => container.querySelector('img').dispatchEvent(new window.Event('load')))
  assert.equal(container.querySelector('.article-image').dataset.imageState,'ready')
  await act(async () => root.unmount())
})
