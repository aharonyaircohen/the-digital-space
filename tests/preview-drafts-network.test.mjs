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

async function guardFixture(target = 'staging', moduleScope = 'preview-drafts') {
  const blocked = []
  const scope = createPreviewProgressScope({baseUrl: origin, target})
  let handler
  const context = {route: async (pattern, callback) => {handler = callback}}
  const page = {context: () => context}
  const install = createNetworkGuard({baseUrl: origin, target, previewProgress: scope, allowedProgressPositionPages: new Set(), blocked})
  await install(context, moduleScope)
  async function send({path = '/api/progress-action', method = 'POST', requestPage = page, url = origin + path,
    body = {courseId: 3, lessonId: 7, action: 'view'}, headers = {}} = {}) {
    let decision
    await handler({request: () => ({url: () => url, method: () => method, frame: () => ({page: () => requestPage}), postDataJSON: () => body, allHeaders: async () => headers}),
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

test('YouTube player POST regression: permitted during preview playback, blocked before and after', async () => {
  const {scope, page, send} = await guardFixture()
  const url = 'https://www.youtube-nocookie.com/youtubei/v1/player?key=fixture'
  assert.equal(await send({url}), 'block')
  // Progress permission alone must never grant external player writes.
  await scope.run(page, {courseId: 3, lessonId: 7}, async () => assert.equal(await send({url}), 'block'))
  await scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {
    assert.equal(await send({url}), 'allow')
  })
  assert.equal(await send({url}), 'block')
})

test('playback scope only permits exact YouTube hosts and player API paths on its own page/context', async () => {
  const {scope, page, context, send} = await guardFixture()
  await scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {
    for (const host of ['www.youtube.com', 'www.youtube-nocookie.com']) {
      for (const path of ['player', 'next', 'log_event']) {
        assert.equal(await send({url: `https://${host}/youtubei/v1/${path}?key=fixture`}), 'allow')
      }
    }
    for (const url of [
      'https://youtube.com/youtubei/v1/player', 'http://www.youtube.com/youtubei/v1/player',
      'https://www.youtube.com:444/youtubei/v1/player', 'https://www.youtube.com.foreign.invalid/youtubei/v1/player',
      'https://foreign.invalid/youtubei/v1/player', 'https://fixture:fixture@www.youtube.com/youtubei/v1/player',
      'https://www.youtube.com/youtubei/v1/', 'https://www.youtube.com/youtubei/v10/player',
      'https://www.youtube.com/youtubei/v1/subscription/subscribe', 'https://www.youtube.com/youtubei/v1/browse',
      'https://www.youtube.com/youtubei/v1/player/extra', 'https://www.youtube.com/youtubei/v1/player/',
      'https://www.youtube.com/api/stats/qoe', 'https://www.youtube.com/$rpc/google.internal.waa.v1.Waa/GenerateIT',
      'https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT',
      'https://rr1.googlevideo.com/videoplayback', origin + '/youtubei/v1/player', origin + '/api/lesson-duration',
      origin + '/api/progress-action', origin + '/admin/api/users',
    ]) assert.equal(await send({url}), 'block', url)
    const url = 'https://www.youtube.com/youtubei/v1/player'
    for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal(await send({url, method}), 'block')
    assert.equal(await send({url, requestPage: {context: () => context}}), 'block', 'other page')
    assert.equal(await send({url, requestPage: {context: () => ({})}}), 'block', 'other context')
    // The registered page cannot migrate its permission to a different context.
    page.context = () => ({})
    assert.equal(await send({url}), 'block')
    page.context = () => context
    assert.equal(await send({url: 'https://rr1.googlevideo.com/videoplayback?range=0-99', method: 'GET'}), 'allow')
  })
})

test('credentialed external player POSTs never continue; native YouTube Origin is retained', async () => {
  const {scope, page, send} = await guardFixture()
  const url = 'https://www.youtube-nocookie.com/youtubei/v1/player'
  await scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {
    for (const headers of [{Authorization: 'fixture'}, {authorization: 'fixture'}, {Cookie: 'fixture'},
      {'proxy-authorization': 'fixture'}, {Origin: origin}]) {
      assert.equal(await send({url, headers}), 'block')
    }
    assert.equal(await send({url, headers: {origin: 'https://www.youtube-nocookie.com', 'content-type': 'application/json'}}), 'allow')
  })
})

test('playback permission is revoked on failure and unavailable to other modules/production/unsafe fixtures', async () => {
  const {scope, page, send} = await guardFixture()
  const url = 'https://www.youtube.com/youtubei/v1/player'
  await assert.rejects(() => scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {
    assert.equal(await send({url}), 'allow')
    await assert.rejects(() => scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {}), /already active/)
    throw new Error('injected playback failure')
  }), /injected playback failure/)
  assert.equal(await send({url}), 'block')
  for (const moduleScope of ['preview-drafts-guest', 'test', 'visual-baseline']) {
    const other = await guardFixture('staging', moduleScope)
    await other.scope.runPlayback(other.page, {courseId: 3, lessonId: 7}, async () => {
      assert.equal(await other.send({url}), 'block')
    })
  }
  const prod = await guardFixture('prod')
  await assert.rejects(() => prod.scope.runPlayback(prod.page, {courseId: 3, lessonId: 7}, async () => {}), /safe staging fixture/)
  for (const courseId of [2, 17530, 17532, 0, 'bad']) {
    await assert.rejects(() => scope.runPlayback(page, {courseId, lessonId: 7}, async () => {}), /safe staging fixture/)
  }
})

test('pending header inspection cannot outlive playback permission; frameless requests fail closed', async () => {
  const {scope, page, context} = await guardFixture()
  let releaseHeaders, pending
  const request = {method: () => 'POST', url: () => 'https://www.youtube.com/youtubei/v1/player',
    frame: () => ({page: () => page}), allHeaders: () => new Promise(resolve => {releaseHeaders = resolve})}
  await scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {
    assert.equal(await scope.preparePlaybackDispatch({...request, frame: () => {throw new Error('no frame')}}, context, 'preview-drafts'), false)
    pending = scope.preparePlaybackDispatch(request, context, 'preview-drafts')
  })
  releaseHeaders({})
  assert.equal(await pending, false)
})

for (const fails of [false, true]) {
  test(`pending player dispatch cannot survive playback ${fails ? 'failure' : 'completion'}`, async () => {
    const {scope, page, send} = await guardFixture()
    let pending
    const playback = scope.runPlayback(page, {courseId: 3, lessonId: 7}, async () => {
      // Browser route handlers run independently from the playback callback.
      // Header inspection resolves immediately; cleanup can run before dispatch.
      pending = send({url: 'https://www.youtube.com/youtubei/v1/player'})
      if (fails) throw new Error('injected completion failure')
    })
    if (fails) await assert.rejects(() => playback, /injected completion failure/)
    else await playback
    assert.equal(await pending, 'block')
  })
}

test('rebased shared guard retains develop admin-only staging login exception', async () => {
  const staging = 'https://course-hub-private-preview.onrender.com'
  for (const [baseUrl, target, label, destination, expected] of [
    [staging, 'staging', 'visual-baseline:admin:390-light', staging, 'allow'],
    ['http://127.0.0.1:33764', 'staging', 'visual-baseline:admin:fixture', 'http://127.0.0.1:33764', 'allow'],
    [staging, 'staging', 'preview-drafts', staging, 'block'],
    [staging, 'staging', 'visual-baseline:admin:390-light', 'https://foreign.invalid', 'block'],
    [staging, 'prod', 'visual-baseline:admin:390-light', staging, 'block'],
    ['https://foreign.invalid', 'staging', 'visual-baseline:admin:390-light', 'https://foreign.invalid', 'block'],
  ]) {
    let handler, actual
    const context = {route: async (_, callback) => {handler = callback}}
    const install = createNetworkGuard({baseUrl, target, blocked: [], allowedProgressPositionPages: new Set(),
      previewProgress: createPreviewProgressScope({baseUrl, target})})
    await install(context, label)
    await handler({request: () => ({method: () => 'POST', url: () => destination + '/admin/api/users/login'}),
      continue: () => {actual = 'allow'}, abort: () => {actual = 'block'}})
    assert.equal(actual, expected, JSON.stringify({baseUrl, target, label, destination}))
  }
})
