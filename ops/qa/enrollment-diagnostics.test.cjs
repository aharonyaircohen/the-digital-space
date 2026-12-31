'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test')
const assert = require('node:assert/strict')
const {sanitizeDiagnostic, fromError} = require('./enrollment-diagnostics.cjs')
const {allowed, ORIGIN, waitForFirstVideo} = require('./enrollment-e2e.cjs')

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

for (const headers of [...['1', '2', '3', '0', '', 'future'].flatMap(value =>
  ['Next-Router-Prefetch', 'next-router-prefetch', 'NEXT-ROUTER-PREFETCH'].map(name => ({[name]: value}))),
  {Purpose: 'prefetch'}, {'sec-purpose': 'prefetch;prerender'}, {PURPOSE: 'PREFETCH'}]) {
  test(`speculative ${JSON.stringify(headers)} cannot poison hydration in either arrival order`, () => {
    for (const prefetchFirst of [true, false]) {
      const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
      const request = (lesson, headers = {}) => ({url: () => `${ORIGIN}/learn/4?lesson=${lesson}&_rsc=fixture`,
        method: () => 'GET', headers: () => headers})
      if (prefetchFirst) {
        assert.equal(allowed(request(11, headers), policy), false)
        assert.equal(policy.canonicalLesson, undefined)
      }
      assert.equal(allowed({url: () => ORIGIN + '/api/progress-action', method: () => 'POST',
        postData: () => JSON.stringify({courseId: 4, lessonId: 10, action: 'view'})}, policy), false)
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


test('canonical readiness requires one positive lesson on the exact bound course URL and selected first button', async () => {
  const policy = {canonicalLesson: '10', owned: false, hydrating: true, progress: 0}
  for (const [url, valid] of [
    [ORIGIN + '/learn/4?lesson=10', true],
    ...['/learn/4', '/learn/4?lesson=11', '/learn/4?lesson=0', '/learn/4?lesson=-1',
      '/learn/4?lesson=01', '/learn/4?lesson=1.5', '/learn/4?lesson=1000000000000000',
      '/learn/4?lesson=10&lesson=10', '/learn/4?lesson=10&_rsc=x',
      '/learn/4?lesson=10&other=1', '/learn/4?lesson=10#fragment',
      '/learn/2?lesson=10', '/learn/4/10?lesson=10'].map(p => [ORIGIN + p, false]),
    ['https://example.invalid/learn/4?lesson=10', false],
    [ORIGIN.replace('https://', 'https://fixture@') + '/learn/4?lesson=10', false],
  ]) {
    const first = {waitFor: async () => {}, count: async () => 1, isVisible: async () => true}
    const page = {locator: () => ({first: () => ({locator: () => first})}), url: () => url,
      waitForURL: async (match, options) => {
        assert.ok(options.timeout > 0 && options.timeout <= 100)
        assert.equal(match(new URL(url)), valid, url)
        if (!valid) throw Object.assign(Error('fixture timeout'), {name: 'TimeoutError'})
      }}
    if (valid) assert.equal(await waitForFirstVideo(page, policy, {timeout: 100}), '10')
    else await assert.rejects(waitForFirstVideo(page, policy, {timeout: 100}), {name: 'TimeoutError'})
  }
  assert.deepEqual(policy, {canonicalLesson: '10', owned: false, hydrating: true, progress: 0})
})

test('only exact bound initial view observes an immutable ID without write authority', () => {
  const request = (body, overrides = {}) => ({url: () => ORIGIN + '/api/progress-action', method: () => 'POST',
    postData: () => typeof body === 'string' ? body : JSON.stringify(body), ...overrides})
  const view = {courseId: 4, lessonId: 10, action: 'view'}
  const invalid = [null, [], {}, '{', {...view, extra: true}, {...view, courseId: 2}, {...view, courseId: '4'},
    {...view, lessonId: '10'}, {...view, lessonId: 0}, {...view, lessonId: -1}, {...view, lessonId: 1.5},
    {...view, lessonId: 1000000000000000}, {...view, action: 'complete'}, {...view, action: 'undo'}, ' '.repeat(2049)]
  for (const body of invalid) {
    const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
    assert.equal(allowed(request(body), policy), false)
    assert.equal(policy.canonicalLesson, undefined)
    assert.equal(policy.progress, 0)
  }
  for (const overrides of [
    {url: () => 'https://example.invalid/api/progress-action'},
    {url: () => ORIGIN + '/api/progress-action?extra=1'},
    {url: () => ORIGIN + '/api/progress-action#extra'}, {method: () => 'GET'},
  ]) {
    const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
    assert.equal(allowed(request(view, overrides), policy), false)
    assert.equal(policy.canonicalLesson, undefined)
  }
  const policy = {hydrating: false, owned: false, lessons: [], progress: 0}
  assert.equal(allowed(request(view), policy), false)
  assert.equal(policy.canonicalLesson, undefined)
  policy.hydrating = true
  for (const lessonId of [10, 11, 10]) {
    assert.equal(allowed(request({...view, lessonId}), policy), false)
    assert.equal(policy.canonicalLesson, '10')
    assert.equal(policy.progress, 0)
    assert.equal(policy.owned, false)
  }
})

test('canonical GET before view is deferred finitely, headerless speculation cannot select ID', async () => {
  const {admitRequest} = require('./enrollment-e2e.cjs')
  const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
  const get = id => ({url: () => ORIGIN + '/learn/4?lesson=' + id, method: () => 'GET'})
  assert.equal(allowed(get(11), policy), false)
  assert.equal(policy.canonicalLesson, undefined)
  const active = admitRequest(get(10), policy, {timeout: 300})
  const speculative = admitRequest(get(11), policy, {timeout: 300})
  assert.equal(policy.canonicalLesson, undefined)
  allowed({url: () => ORIGIN + '/api/progress-action', method: () => 'POST',
    postData: () => JSON.stringify({courseId: 4, lessonId: 10, action: 'view'})}, policy)
  assert.deepEqual(await Promise.all([active, speculative]), [true, false])
  const unobserved = {hydrating: true, owned: false, lessons: [], progress: 0}
  const started = Date.now()
  assert.equal(await admitRequest(get(10), unobserved, {timeout: 50}), false)
  assert.ok(Date.now() - started < 1000)
  assert.equal(unobserved.canonicalLesson, undefined)
  assert.equal(unobserved.progress, 0)
})

test('discovery and player waits expose distinct closed failure names', async () => {
  const timeout = () => {throw Object.assign(Error('untrusted secret'), {name: 'TimeoutError'})}
  const first = {waitFor: timeout}
  const page = {locator: () => ({first: () => ({locator: () => first})})}
  await assert.rejects(waitForFirstVideo(page, {}, {timeout: 10}), /first-video-selection-timeout/)
  first.waitFor = async () => {}
  await assert.rejects(waitForFirstVideo(page, {hydrating: true}, {timeout: 10}), /initial-view-observation-timeout/)
  page.waitForURL = timeout
  await assert.rejects(waitForFirstVideo(page, {canonicalLesson: '10'}, {timeout: 10}), /canonical-url-timeout/)
  const {waitForVideoPlayer} = require('./enrollment-e2e.cjs')
  await assert.rejects(waitForVideoPlayer({getByRole: () => ({click: timeout})}), /video-activation-timeout/)
  await assert.rejects(waitForVideoPlayer({getByRole: () => ({click: async () => {}}), locator: () => ({waitFor: timeout})}), /video-player-timeout/)
})


test('Next route-group and dynamic-segment chunks hydrate without widening other requests', () => {
  const policy = {lessons: [], owned: false}
  for (const asset of [
    '/_next/static/chunks/app/(learner)/learn/%5BcourseId%5D/page-a1.js',
    '/_next/static/chunks/app/(learner)/learn/[courseId]/page-a1.js',
    '/_next/static/chunks/app/(landing)/courses/page-a1.js',
  ]) {
    const request = {url: () => ORIGIN + asset, method: () => 'GET', postData: () => ''}
    assert.equal(allowed(request, policy), true, asset)
    assert.equal(allowed({...request, method: () => 'POST'}, policy), false)
    assert.equal(allowed({...request, url: () => ORIGIN + asset + '?extra=1'}, policy), false)
    assert.equal(allowed({...request, url: () => 'https://outside.example.invalid' + asset}, policy), false)
  }
  for (const asset of ['/admin/(learner)/users', '/assets/(learner)/script.js', '/learn/2', '/_next/static/../server/app.js']) {
    assert.equal(allowed({url: () => ORIGIN + asset, method: () => 'GET'}, policy), false)
  }
})
