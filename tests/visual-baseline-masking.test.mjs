import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { validRegions, captureMaskedScreenshot, MASK_COLOR } = require('../ops/qa/visual-baseline-masking.cjs')
const box = Object.freeze({ x: 10, y: 20, width: 80, height: 24 })

function pageWith(groups, bytes = Buffer.from('masked')) {
  const calls = []
  let index = 0
  const page = {
    calls,
    locator: () => {
      const regions = groups[index++] || []
      const locator = { evaluateAll: async () => regions, filter: () => locator, locator: () => locator }
      return locator
    },
    screenshot: async (options) => { calls.push(options); return bytes },
  }
  return page
}

test('geometry handles no names, wrapping, multiple boxes and full-page/viewport clipping without mutation', () => {
  assert.equal(validRegions([]), true)
  assert.equal(validRegions([], true), false)
  const boxes = Object.freeze([box, Object.freeze({ x: -5, y: 1600, width: 200, height: 70 })])
  assert.equal(validRegions(boxes, true), true)
  assert.deepEqual(boxes[0], box)
  for (const value of [null, {}, [null], [{ ...box, x: NaN }], [{ ...box, y: Infinity }], [{ ...box, width: 0 }], [{ ...box, height: -1 }]]) {
    assert.equal(validRegions(value), false)
  }
})

test('all pages use path-free opaque live locator masks, including multiple and fallback regions', async () => {
  const page = pageWith([[box, box], [box], [box]])
  const result = await captureMaskedScreenshot(page, { publicNameRequired: true, accountNameRequired: true, fullPage: false })
  assert.equal(result.masking.regions, 4)
  assert.equal(result.masking.status, 'masked')
  assert.equal(result.bytes.toString(), 'masked')
  assert.equal(page.calls.length, 1)
  assert.equal('path' in page.calls[0], false)
  assert.equal(page.calls[0].maskColor, MASK_COLOR)
  assert.equal(page.calls[0].mask.length, 7)
  assert.equal(page.calls[0].fullPage, false)
})

test('missing/invalid required geometry refuses before screenshot and never returns raw errors', async () => {
  for (const [groups, options] of [
    [[], { publicNameRequired: true }], [[], { accountNameRequired: true }],
    [[[{ ...box, width: 0 }]], {}], [[[{ ...box, x: NaN }]], {}],
  ]) {
    const page = pageWith(groups)
    await assert.rejects(captureMaskedScreenshot(page, options), { code: 'name-mask-unresolved', message: 'name-mask-unresolved' })
    assert.equal(page.calls.length, 0)
  }
  const page = pageWith([])
  page.screenshot = async () => { throw Error('SYNTHETIC_PRIVATE_TEXT') }
  await assert.rejects(captureMaskedScreenshot(page), (error) => !error.message.includes('SYNTHETIC_PRIVATE_TEXT'))
})

test('injected buffers cannot bypass any known or required mask', async () => {
  for (const [groups, options] of [[[box], {}], [[], { publicNameRequired: true }], [[], { accountNameRequired: true }]]) {
    const page = pageWith([groups])
    await assert.rejects(captureMaskedScreenshot(page, { ...options, screenshotBytes: Buffer.from('raw') }))
    assert.equal(page.calls.length, 0)
  }
  const page = pageWith([])
  const result = await captureMaskedScreenshot(page, { screenshotBytes: Buffer.from('synthetic') })
  assert.equal(result.masking.status, 'not-needed')
  assert.equal(page.calls.length, 0)
})

test('marker changes during capture invalidate bytes before persistence', async () => {
  const page = pageWith([[box]])
  let inspections = 0
  page.locator = () => {
    const locator = { evaluateAll: async () => (++inspections <= 3 ? [box] : []), filter: () => locator, locator: () => locator }
    return locator
  }
  await assert.rejects(captureMaskedScreenshot(page, { publicNameRequired: true }))
})


test('path options and shell-only matches cannot satisfy required account name regions', async () => {
  const page = pageWith([[], [], [], [box]])
  await assert.rejects(captureMaskedScreenshot(page, { accountNameRequired: true }))
  assert.equal(page.calls.length, 0)
  const clean = pageWith([])
  await assert.rejects(captureMaskedScreenshot(clean, { path: '/unused.png' }))
  assert.equal(clean.calls.length, 0)
})


test('unrelated editable values cannot satisfy required email-text coverage', async () => {
  const page = pageWith([[], [], [], [], [], [], [box]])
  await assert.rejects(captureMaskedScreenshot(page, { emailRequired: true }), { code: 'name-mask-unresolved' })
  assert.equal(page.calls.length, 0)
  const covered = pageWith([[], [], [], [], [], [box], [box]])
  const result = await captureMaskedScreenshot(covered, { emailRequired: true })
  assert.equal(result.masking.status, 'masked')
  assert.equal(covered.calls.length, 1)
})
