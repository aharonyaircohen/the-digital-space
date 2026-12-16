import test from 'node:test'
import assert from 'node:assert/strict'
import policy from '../ops/qa/site-home-policy.cjs'
const base = 'https://staging.example.test'
test('visual QA loads approved brand images but blocks external navigation and writes', () => {
  for (const host of ['images.unsplash.com', 'images.pexels.com']) {
    assert.equal(policy.allowRequest({url: 'https://' + host + '/photo.jpg', method: 'GET', resourceType: 'image'}, base), true)
    assert.equal(policy.allowRequest({url: 'https://' + host + '/', method: 'GET', resourceType: 'document'}, base), false)
    assert.equal(policy.allowRequest({url: 'https://' + host + '/', method: 'POST', resourceType: 'image'}, base), false)
  }
  assert.equal(policy.allowRequest({url: base + '/courses', method: 'GET', resourceType: 'document'}, base), true)
  assert.equal(policy.allowRequest({url: base + '/api', method: 'POST', resourceType: 'fetch'}, base), false)
  assert.equal(policy.allowRequest({url: 'https://other.example.test/a.jpg', method: 'GET', resourceType: 'image'}, base), false)
})
test('visual QA rejects incomplete and broken images', () => {
  assert.deepEqual(policy.imageFailures([{src: 'loaded', complete: true, naturalWidth: 100}]), [])
  assert.deepEqual(policy.imageFailures([{src: 'broken', complete: true, naturalWidth: 0}, {src: 'pending', complete: false, naturalWidth: 100}]), ['broken', 'pending'])
})
