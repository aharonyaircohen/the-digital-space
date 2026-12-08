import assert from 'node:assert/strict'
import test from 'node:test'
import {sameOriginGet, createPreviewProgressScope, createNetworkGuard} from '../ops/qa/preview-drafts-network.cjs'

import {createPlaybackCaptureClock, normalizeCapturedAt} from '../progress/playback.ts'

const origin = 'https://staging.example.invalid'

test('API helper rejects foreign and credential-bearing destinations before touching the authenticated client', async () => {
  const calls = []
  const get = sameOriginGet(origin + '/path', {get: async (...args) => {calls.push(args); return {status: () => 200}}})
  for (const url of ['https://foreign.invalid/api', '//foreign.invalid/api', 'http://staging.example.invalid/api',
    'https://staging.example.invalid.foreign.invalid/api', 'https://fixture:fixture@staging.example.invalid/api']) {
    await assert.rejects(() => get(url), /Foreign API destination/)
  }
  assert.equal(calls.length, 0)
  await get('/admin/api/courses')
  assert.equal(calls[0][0], origin + '/admin/api/courses')
  assert.deepEqual(calls[0][1].headers, {Origin: origin})
  assert.equal(calls[0][1].maxRedirects, 0)
})

for (const status of [301, 302, 303, 307, 308]) {
  test(`API helper never follows HTTP ${status}`, async () => {
    let calls = 0
    const get = sameOriginGet(origin, {get: async (url, options) => {
      calls++
      assert.equal(options.maxRedirects, 0)
      return {status: () => status}
    }})
    await assert.rejects(() => get('/admin/api/courses'), /API redirect refused/)
    assert.equal(calls, 1)
  })
}

async function guardFixture(target = 'staging') {
  const blocked = []
  const scope = createPreviewProgressScope({baseUrl: origin, target})
  let handler
  const context = {route: async (pattern, callback) => {handler = callback}}
  const page = {context: () => context}
  const install = createNetworkGuard({baseUrl: origin, target, previewProgress: scope, allowedProgressPositionPages: new Set(), blocked})
  await install(context, 'test')
  async function send({path = '/api/progress-action', method = 'POST', requestPage = page, url = origin + path,
    body = {courseId: 3, lessonId: 7, action: 'view'}} = {}) {
    let decision
    await handler({request: () => ({url: () => url, method: () => method, frame: () => ({page: () => requestPage}), postDataJSON: () => body}),
      continue: () => {decision = 'allow'}, abort: () => {decision = 'block'}})
    return decision
  }
  return {scope, page, context, blocked, send}
}

test('actual installed guard only permits selected same-origin progress on its registered page during the step', async () => {
  const {scope, page, context, send, blocked} = await guardFixture()
  assert.equal(await send(), 'block')
  await scope.run(page, {courseId: '3', lessonId: 7}, async () => {
    assert.equal(await send(), 'allow')
    assert.equal(await send({path: '/api/progress-position', body: {courseId: 3, lessonId: 7, positionSeconds: 4, capturedAt: '2026-12-08T19:00:00Z'}}), 'allow')
    for (const path of ['/api/progress-action/', '/api/progress-action?extra=1', '/api/progress-action-other', '/api/lesson-duration', '/admin/api/users', '/api/survey-submit']) {
      assert.equal(await send({path}), 'block', path)
    }
    for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal(await send({method}), 'block')
    assert.equal(await send({url: 'https://foreign.invalid/api/progress-action'}), 'block')
    assert.equal(await send({requestPage: {context: () => context}}), 'block', 'different page, same context')
    const otherContext = {}
    assert.equal(await send({requestPage: {context: () => otherContext}}), 'block', 'different context')
    for (const body of [{courseId: 3, lessonId: 8, action: 'view'}, {courseId: 5, lessonId: 7, action: 'view'},
      {courseId: 3, lessonId: 7, action: 'complete'}, {courseId: 3, lessonId: 7, action: 'undo'}]) {
      assert.equal(await send({body}), 'block')
    }
    assert.equal(await send({path: '/api/progress-position', body: {courseId: 3, lessonId: 7, positionSeconds: -1, capturedAt: 'bad'}}), 'block')
  })
  assert.equal(await send(), 'block')
  assert.ok(blocked.length > 10)
})

test('progress scope revokes access on failure and refuses production/protected fixture writes', async () => {
  const {scope, page, send} = await guardFixture()
  await assert.rejects(() => scope.run(page, {courseId: 3, lessonId: 7}, async () => {
    assert.equal(await send(), 'allow')
    throw new Error('injected')
  }), /injected/)
  assert.equal(await send(), 'block')
  for (const courseId of [2, '02', 17530, 17532, 0, 'bad']) {
    await assert.rejects(() => scope.run(page, {courseId, lessonId: 7}, async () => assert.fail('must not run')), /safe staging fixture/)
  }
  const production = await guardFixture('prod')
  await assert.rejects(() => production.scope.run(production.page, {courseId: 3, lessonId: 7}, async () => {}), /safe staging fixture/)
  assert.equal(await production.send(), 'block')
})

test('login exceptions remain same-origin and unrelated POSTs remain blocked without progress permission', async () => {
  const {send} = await guardFixture()
  for (const path of ['/auth/test-login', '/login/test', '/api/users/login']) {
    assert.equal(await send({path}), 'allow')
    assert.equal(await send({url: 'https://foreign.invalid' + path}), 'block')
  }
  assert.equal(await send({path: '/api/progress-position'}), 'block')
  assert.equal(await send({path: '/admin/api/courses'}), 'block')
})


test('existing staging mock position permission cannot grant preview action writes', async () => {
  const blocked = []
  let handler
  const context = {route: async (pattern, callback) => {handler = callback}}
  const page = {context: () => context}
  const mockPages = new Set([page])
  const install = createNetworkGuard({baseUrl: origin, target: 'staging', blocked,
    previewProgress: createPreviewProgressScope({baseUrl: origin, target: 'staging'}), allowedProgressPositionPages: mockPages})
  await install(context, 'mock')
  for (const [path, expected] of [['/api/progress-position', 'allow'], ['/api/progress-action', 'block'], ['/api/lesson-duration', 'block']]) {
    let actual
    await handler({request: () => ({method: () => 'POST', url: () => origin + path, frame: () => ({page: () => page})}),
      continue: () => {actual = 'allow'}, abort: () => {actual = 'block'}})
    assert.equal(actual, expected)
  }
})

test('installed guard accepts actual player capture-clock timestamps and rejects malformed timestamps', async () => {
  const {scope, page, send} = await guardFixture()
  const capturedAt = createPlaybackCaptureClock().capture(Date.parse('2026-12-08T19:00:00Z'))
  assert.equal(typeof capturedAt, 'number')
  assert.notEqual(normalizeCapturedAt(capturedAt), null)
  const position = value => ({path: '/api/progress-position',
    body: {courseId: 3, lessonId: 7, positionSeconds: 4, capturedAt: value}})
  assert.equal(await send(position(capturedAt)), 'block')
  await scope.run(page, {courseId: 3, lessonId: 7}, async () => {
    assert.equal(await send(position(capturedAt)), 'allow')
    assert.equal(await send(position(normalizeCapturedAt(capturedAt))), 'allow')
    for (const invalid of [null, true, {}, '', 'bad', NaN, Infinity, -Infinity, 9e15]) {
      assert.equal(normalizeCapturedAt(invalid), null)
      assert.equal(await send(position(invalid)), 'block')
    }
  })
  assert.equal(await send(position(capturedAt)), 'block')
})
