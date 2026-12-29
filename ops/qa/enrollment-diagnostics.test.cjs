'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test')
const assert = require('node:assert/strict')
const {sanitizeDiagnostic, fromError} = require('./enrollment-diagnostics.cjs')
const {allowed, ORIGIN} = require('./enrollment-e2e.cjs')

test('enrollment diagnostics retain literal codes and drop all untrusted fields', () => {
  assert.deepEqual(sanitizeDiagnostic({step: 'enrollment-row', reason: 'collection-count-or-pagination',
    url: 'https://example.invalid/?code=fixture-code', email: 'private@example.invalid'}),
  {step: 'enrollment-row', reason: 'collection-count-or-pagination'})
  for (const value of [null, undefined, {}, 'private@example.invalid',
    {step: 'https://example.invalid/?state=private', reason: 'Bearer fixture-private'},
    {step: {}, reason: {toString() {throw Error('must not coerce')}}},
    {step: 'setup\nprivate@example.invalid', reason: 'progress-save\nprivate@example.invalid'}]) {
    assert.deepEqual(sanitizeDiagnostic(value), {step: 'enrollment-lifecycle', reason: 'enrollment-browser-failed'})
  }
})

test('browser diagnostics never serialize exception messages, stacks, causes or thrown primitives', () => {
  const privateText = 'private@example.invalid https://example.invalid/?code=private Cookie: private'
  const timeout = Object.assign(Error(privateText), {name: 'TimeoutError', cause: privateText})
  assert.deepEqual(fromError('lesson-discovery', timeout), {step: 'lesson-discovery', reason: 'browser-timeout'})
  assert.deepEqual(fromError('google-callback', Error('callback-return')), {step: 'google-callback', reason: 'callback-return'})
  for (const error of [Error(privateText), privateText, null, undefined, {message: privateText, stack: privateText}]) {
    assert.deepEqual(fromError('google-attempt', error), {step: 'google-attempt', reason: 'enrollment-browser-failed'})
  }
})

for (const headers of [{'Next-Router-Prefetch': '1'}, {'next-router-prefetch': '1'},
  {Purpose: 'prefetch'}, {'sec-purpose': 'prefetch;prerender'}, {PURPOSE: 'PREFETCH'}]) {
  test(`speculative ${Object.keys(headers)[0]} cannot poison hydration in either arrival order`, () => {
    for (const prefetchFirst of [true, false]) {
      const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
      const request = (lesson, headers = {}) => ({url: () => `${ORIGIN}/learn/4?lesson=${lesson}&_rsc=fixture`,
        method: () => 'GET', headers: () => headers})
      if (prefetchFirst) {
        assert.equal(allowed(request(11, headers), policy), false)
        assert.equal(policy.canonicalLesson, undefined)
      }
      assert.equal(allowed(request(10), policy), true)
      assert.equal(allowed(request(11, headers), policy), false)
      assert.equal(policy.canonicalLesson, '10')
      assert.equal(policy.owned, false)
      assert.equal(policy.progress, 0)
      assert.equal(allowed(request(11), policy), false)
      assert.equal(allowed({...request(10), url: () => ORIGIN + '/learn/2?lesson=10'}, policy), false)
      assert.equal(allowed({...request(10), url: () => 'https://example.invalid/learn/4?lesson=10'}, policy), false)
      assert.equal(allowed({...request(10, headers), method: () => 'POST', url: () => ORIGIN + '/api/progress-action',
        postData: () => JSON.stringify({courseId: 4, lessonId: 10, action: 'complete'})}, policy), false)
    }
  })
}
