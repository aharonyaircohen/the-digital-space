import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const { validateConfig, allowRequest } = require('../ops/qa/resume-thumbnail.cjs')
const origin = 'https://course-hub-private-preview.onrender.com'
const valid = { TARGET: 'staging', BASE_URL: origin, KOD_THUMB_FIXTURE_SOURCE: process.cwd(), OUT_DIR: '/tmp/qa' }

test('isolated thumbnail QA requires staging and an explicit repository source', () => {
  assert.equal(validateConfig(valid).offline, false)
  assert.equal(validateConfig({ ...valid, KOD_THUMB_OFFLINE: '1' }).offline, true)
  for (const change of [{ TARGET: 'prod' }, { BASE_URL: 'https://gameofcreation.tech' },
    { KOD_THUMB_FIXTURE_SOURCE: '' }, { KOD_THUMB_FIXTURE_SOURCE: 'relative' }, { KOD_THUMB_OFFLINE: 'yes' }]) {
    assert.throws(() => validateConfig({ ...valid, ...change }))
  }
})

test('thumbnail QA permits only read requests and exact staging credential login', () => {
  assert.equal(allowRequest('GET', origin + '/learn/3', origin), true)
  assert.equal(allowRequest('POST', origin + '/api/users/login', origin), true)
  for (const pathname of ['/api/progress-action', '/api/progress-position', '/api/lesson-duration', '/api/users/login/']) {
    assert.equal(allowRequest('POST', origin + pathname, origin), false)
  }
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal(allowRequest(method, origin + '/api/users/login', origin), false)
  assert.equal(allowRequest('POST', 'https://other.invalid/api/users/login', origin), false)
})

test('live continue QA rejects broken, unsafe or missing artwork and accepts loaded images or fallback', async () => {
  const { Window } = await import('happy-dom')
  const { liveThumbnailStates } = require('../ops/qa/resume-thumbnail.cjs')
  const window = new Window()
  const document = window.document
  document.body.innerHTML = '<button><img alt="" src="https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg"><span>להמשיך: synthetic</span></button>'
  const label = document.querySelector('span')
  const image = document.querySelector('img')
  const bounds = () => ({ width: 160, height: 90 })
  image.getBoundingClientRect = bounds
  Object.defineProperties(image, { complete: { configurable: true, value: true }, naturalWidth: { configurable: true, value: 0 }, currentSrc: { get: () => image.src } })
  const state = () => liveThumbnailStates([label])[0]
  assert.equal(state().valid, false, 'a label cannot conceal a broken image')
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 480 })
  assert.deepEqual(state(), { valid: true, state: 'image' })
  image.src = 'https://other.invalid/image.jpg'
  assert.equal(state().valid, false)
  const fallback = document.createElement('span')
  fallback.setAttribute('aria-hidden', 'true')
  fallback.style.cssText = 'display:block;background-color:rgb(200, 200, 200)'
  fallback.getBoundingClientRect = bounds
  image.replaceWith(fallback)
  assert.deepEqual(state(), { valid: true, state: 'fallback' })
  fallback.remove()
  assert.deepEqual(state(), { valid: false, state: 'missing' })
  await window.happyDOM.close()
})
