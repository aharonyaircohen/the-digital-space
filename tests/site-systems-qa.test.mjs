import test from 'node:test'
import assert from 'node:assert/strict'
import {Window} from 'happy-dom'
import qa from '../ops/qa/site-systems.cjs'
import shell from '../ops/qa/site-shell.cjs'

test('systems browser state detects loaded and broken header logo with current shell gate', () => {
  const {document} = new Window()
  document.body.innerHTML = '<header data-site-header><div data-site-header-container><a id="learner-brand" href="/"><img></a></div></header><nav data-site-breadcrumbs><span aria-current="page">Systems</span></nav><footer data-site-footer></footer>'
  document.querySelector('header').getBoundingClientRect = () => ({x: 0, y: 0, width: 1280, height: 77})
  const image = document.querySelector('img')
  Object.defineProperty(image, 'complete', {value: true, configurable: true})
  Object.defineProperty(image, 'naturalWidth', {value: 200, configurable: true})
  assert.deepEqual(shell.headerFailures(qa.shellState(document, 1280)), [])
  Object.defineProperty(image, 'naturalWidth', {value: 0})
  assert.ok(shell.headerFailures(qa.shellState(document, 1280)).includes('logo-image-not-loaded'))
  Object.defineProperty(image, 'naturalWidth', {value: 200})
  Object.defineProperty(image, 'complete', {value: false})
  assert.ok(shell.headerFailures(qa.shellState(document, 1280)).includes('logo-image-not-loaded'))
})
