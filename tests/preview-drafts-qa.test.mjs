import assert from 'node:assert/strict'
import test from 'node:test'
import {EventEmitter} from 'node:events'
import {runInNewContext} from 'node:vm'
import {runPreviewDrafts, checkPublicExclusions} from '../ops/qa/preview-drafts.cjs'
import {createPlaybackCaptureClock} from '../progress/playback.ts'
import {createNetworkGuard, createPreviewProgressScope} from '../ops/qa/preview-drafts-network.cjs'
import {withProgressResponse} from '../ops/qa/preview-drafts-playback.cjs'

const origin = 'https://staging.example.invalid'
const title = 'Synthetic draft'
const publicPaths = ['/courses/masa-banishima', '/courses', '/sitemap.xml']
const response = (status, data = {}) => ({ok: () => status >= 200 && status < 300, status: () => status,
  json: async () => data, text: async () => typeof data === 'string' ? data : JSON.stringify(data)})

function fixture({preview = true, lessonsStatus = 200, lessonBody = {docs: [{id: 7, youtubeUrl: 'fixture'}]},
  noCourse = false, badRestore = false, saveStatus = 200, playbackFails = false,
  playerSignal = null, signalUrl = 'https://www.youtube-nocookie.com/youtubei/v1/player',
  signalMethod = 'POST', signalHttp = 200, foreignFrame = false, jsonFails = false, delayedSignal = false,
  playerSignals = null, mediaRuntimeFails = false} = {}) {
  const records = [], requests = [], contexts = [], guarded = []
  let persisted = 0, active = false, video = {currentTime: 0, paused: true}, playerClicks = 0
  let authenticatedPage
  const browser = {newContext: async () => {
    const anonymous = contexts.length > 0
    let routeHandler
    const captureClock = createPlaybackCaptureClock()
    const context = {route: async (pattern, handler) => {routeHandler = handler}, closed: false, close: async () => {context.closed = true}, newPage: async () => page}
    const checkPlayerPost = async expected => {
      let allowed = false
      await routeHandler({request: () => ({frame: () => ({page: () => page}), method: () => 'POST',
        url: () => 'https://www.youtube-nocookie.com/youtubei/v1/player', allHeaders: async () => ({})}),
      continue: () => {allowed = true}, abort: () => {}})
      assert.equal(allowed, expected, 'Player POST must follow the actual playback scope')
    }
    const emitProgress = async (path, body, data = {}) => {
      const req = {frame: () => ({page: () => page}), method: () => 'POST', url: () => origin + path, postDataJSON: () => body}
      let allowed = false
      await routeHandler({request: () => req, continue: () => {allowed = true}, abort: () => {}})
      assert.equal(allowed, true, `Representative player request blocked: ${path}`)
      page.emit('response', {...response(path.endsWith('position') ? saveStatus : 200, data), request: () => req})
    }
    const frame = {
      evaluate: async fn => {
        if (mediaRuntimeFails) throw new TypeError('synthetic media runtime failure')
        return runInNewContext(`(${fn.toString()})()`, {document: {querySelector: () => video}})
      },
      waitForFunction: async (fn, arg) => {
        if (playbackFails || !runInNewContext(`(${fn.toString()})(arg)`, {arg, document: {querySelector: () => video}})) throw Object.assign(new Error('media condition failed'), {name: 'TimeoutError'})
      },
      locator: selector => ({waitFor: async () => {}, click: async () => {
        assert.equal(selector, '.ytp-play-button')
        playerClicks++
        video.paused = !video.paused
        if (!video.paused) video.currentTime = Math.max(video.currentTime + 4, 4)
        else {
          persisted = Math.floor(video.currentTime)
          await emitProgress('/api/progress-position', {courseId: 3, lessonId: 7, positionSeconds: persisted, capturedAt: captureClock.capture(Date.now())}, {lastPositionSeconds: persisted})
        }
      }}),
    }
    const page = Object.assign(new EventEmitter(), {
      context: () => context,
      goto: async url => {
        await checkPlayerPost(false)
        page.currentUrl = anonymous && url.includes('/learn/') ? origin + '/login' : url
        if (url.includes('/learn/3') && preview && !anonymous) await emitProgress('/api/progress-action', {courseId: 3, lessonId: 7, action: 'view'})
        return response(!preview && url.includes('/learn/3') && !anonymous ? 404 : 200)
      },
      url: () => page.currentUrl,
      reload: async () => {
        active = false
        video = {currentTime: badRestore ? 0 : persisted, paused: true}
        await emitProgress('/api/progress-action', {courseId: 3, lessonId: 7, action: 'view'})
        return response(200)
      },
      fill: async () => {}, click: async () => {}, waitForURL: async () => {},
      getByRole: () => ({click: async () => {
        await checkPlayerPost(true); active = true
        for (const signal of playerSignals || (playerSignal ? [{status: playerSignal, delay: delayedSignal ? 10 : 0}] : [])) page.emit('response', {
          ...response(signalHttp), request: () => ({url: () => signalUrl, method: () => signalMethod,
            frame: () => foreignFrame ? {} : frame}),
          json: async () => {
            if (signal.delay) await new Promise(resolve => setTimeout(resolve, signal.delay))
            if (jsonFails) throw new Error('invalid JSON')
            return {playabilityStatus: {status: signal.status, reason: 'unsafe raw body must not enter records'}}
          },
        })
      }}),
      locator: selector => ({
        innerText: async () => preview ? title : 'Library',
        count: async () => selector.startsWith('iframe') ? Number(active) : Number(preview),
        waitFor: async () => {assert.equal(active, true)},
        getAttribute: async () => `https://www.youtube-nocookie.com/embed/fixture?start=${badRestore ? 0 : persisted}`,
        elementHandle: async () => ({contentFrame: async () => frame}),
      }),
      request: {get: async (url, options) => {
        requests.push({url, options, anonymous})
        const path = new URL(url).pathname
        if (publicPaths.includes(path)) return response(200, 'Baseline public page')
        if (anonymous) return response(403)
        if (path === '/admin/api/courses') return noCourse || !preview ? response(403) : response(200, {docs: [{id: 3, title, state: 'draft', format: 'video'}]})
        if (path === '/admin/api/courses/3') return preview ? response(200, {id: 3, title, state: 'draft'}) : response(403)
        if (path === '/admin/api/lessons') return response(lessonsStatus, lessonBody)
        throw new Error('Unexpected request')
      }},
    })
    contexts.push(context)
    if (!anonymous) authenticatedPage = page
    return context
  }}
  const scope = createPreviewProgressScope({baseUrl: origin, target: 'staging'})
  const install = createNetworkGuard({baseUrl: origin, target: 'staging', previewProgress: scope,
    allowedProgressPositionPages: new Set(), blocked: []})
  const run = (extra = {}) => runPreviewDrafts({browser, baseUrl: origin, email: 'fixture', password: 'fixture',
    courseId: '3', courseTitle: title, expectPreview: String(preview), installNetworkGuard: async (c, label) => {guarded.push(c); await install(c, label)},
    record: row => records.push(row), note: () => {}, withProgress: scope.run, withPlayback: scope.runPlayback, ...extra})
  return {run, records, requests, contexts, guarded, scope, get page() {return authenticatedPage}, get playerClicks() {return playerClicks}}
}

test('no-grant unconfigured target retains explicit N/A and closes its guarded context', async () => {
  const f = fixture({noCourse: true})
  const result = await f.run({courseId: undefined})
  assert.equal(result.skipped, true)
  assert.match(f.records[0].detail, /N\/A\/skip:/)
  assert.equal(f.contexts[0].closed, true)
  assert.equal(f.guarded.length, 1)
})

for (const preview of [true, false]) {
  test(`${preview ? 'preview' : 'regular'} learner checks all public exclusions authenticated and anonymous`, async () => {
    const f = fixture({preview})
    await f.run()
    for (const label of ['authenticated', 'anonymous']) {
      for (const path of publicPaths) {
        const row = f.records.find(row => row.name === `${label} public exclusion ${path}`)
        assert.equal(row?.ok, true)
        assert.equal(f.requests.filter(r => r.anonymous === (label === 'anonymous') && new URL(r.url).pathname === path).length, 1)
      }
    }
    assert.ok(f.records.every(row => row.ok), JSON.stringify(f.records))
    assert.equal(f.contexts.length, 2)
    assert.equal(f.guarded.length, 2)
    assert.ok(f.contexts.every(c => c.closed))
    assert.ok(f.requests.every(r => r.options.headers.Origin === origin && r.options.maxRedirects === 0))
    if (!preview) assert.equal(f.playerClicks, 0)
  })
}

test('preview activates real-player boundary, advances, saves and reloads at server position', async () => {
  const f = fixture()
  await f.run()
  for (const name of ['permitted draft course REST', 'permitted enrolled draft course', 'draft video iframe activated',
    'draft video playback advances', 'draft progress saved', 'draft progress restored']) assert.equal(f.records.find(row => row.name === name)?.ok, true)
  assert.ok(f.playerClicks >= 2)
  assert.equal(f.page.listenerCount('response'), 0)
  const request = {method: () => 'POST', url: () => origin + '/api/progress-action', frame: () => ({page: () => f.page}),
    postDataJSON: () => ({courseId: 3, lessonId: 7, action: 'view'})}
  assert.equal(f.scope.allows(request, f.page.context()), false, 'permission revoked after success')
  assert.equal(await f.scope.preparePlaybackDispatch({...request, url: () => 'https://www.youtube.com/youtubei/v1/player',
    allHeaders: async () => ({})}, f.page.context(), 'preview-drafts'), false)
})

for (const [label, options, error] of [
  ['save rejected', {saveStatus: 403}, /Progress save HTTP 403/],
  ['restore mismatch', {badRestore: true}, /saved server position/],
  ['no playback', {playbackFails: true}, /media condition failed/],
]) {
  test(`preview fails closed on ${label}, cleans permission/listeners and already checked exclusions`, async () => {
    const f = fixture(options)
    await assert.rejects(() => f.run(), error)
    assert.ok(!f.records.some(row => row.name === 'draft progress restored'))
    assert.equal(f.records.filter(row => row.name.includes('public exclusion')).length, 6)
    assert.ok(f.contexts.every(c => c.closed))
    assert.equal(f.page.listenerCount('response'), 0)
    const request = {method: () => 'POST', url: () => origin + '/api/progress-action', frame: () => ({page: () => f.page}),
      postDataJSON: () => ({courseId: 3, lessonId: 7, action: 'view'})}
    assert.equal(f.scope.allows(request, f.page.context()), false)
    assert.equal(await f.scope.preparePlaybackDispatch({...request, url: () => 'https://www.youtube.com/youtubei/v1/player',
      allHeaders: async () => ({})}, f.page.context(), 'preview-drafts'), false)
  })
}

for (const [label, status, body] of [
  ['forbidden', 403, {}], ['server error', 500, {}], ['missing docs', 200, {}], ['invalid docs', 200, {docs: {}}],
]) {
  test(`preview lesson discovery fails on ${label} instead of N/A`, async () => {
    const f = fixture({lessonsStatus: status, lessonBody: body})
    await assert.rejects(() => f.run(), /Lesson discovery/)
    assert.ok(f.contexts.every(c => c.closed))
    assert.ok(!f.records.some(row => /N\/A/.test(row.detail)))
  })
}

test('public exclusion detects leaked title/link and refuses auth/server/redirect statuses and missing title', async () => {
  for (const [status, body, knownTitle] of [[200, title, title], [200, '<a href="/learn/3">Draft</a>', title],
    [403, '', title], [500, '', title], [302, '', title], [200, '', undefined]]) {
    const records = []
    await checkPublicExclusions({get: async () => response(status, body), origin, id: '3', title: knownTitle,
      label: 'authenticated', report: (name, ok) => records.push({name, ok})})
    assert.equal(records.length, 3)
    assert.ok(records.every(row => !row.ok))
  }
})

test('response correlation ignores a foreign origin, other lesson and other endpoint', async () => {
  const page = new EventEmitter()
  const emit = (url, lessonId, data) => page.emit('response', {...response(200, data), request: () => ({
    url: () => url, method: () => 'POST', postDataJSON: () => ({courseId: 3, lessonId, action: 'view'}),
  })})
  const result = await withProgressResponse(page, {origin, pathname: '/api/progress-action', courseId: 3, lessonId: 7}, async () => {
    emit('https://foreign.invalid/api/progress-action', 7, {wrong: true})
    emit(origin + '/api/progress-action', 8, {wrong: true})
    emit(origin + '/api/progress-position', 7, {wrong: true})
    emit(origin + '/api/progress-action', 7, {correct: true})
  })
  assert.deepEqual(result.data, {correct: true})
  assert.equal(page.listenerCount('response'), 0)
})

for (const delayedSignal of [false, true]) {
  test(`LOGIN_REQUIRED explicitly skips all unverified playback checks (async=${delayedSignal})`, async () => {
    const f = fixture({playerSignal: 'LOGIN_REQUIRED', playbackFails: true, delayedSignal})
    const result = await f.run()
    const skipped = f.records.filter(row => row.status === 'external-skip')
    assert.deepEqual(skipped.map(row => row.name), ['draft video playback advances', 'draft progress saved', 'draft progress restored'])
    assert.ok(skipped.every(row => row.ok === null && /LOGIN_REQUIRED/.test(row.detail)))
    assert.ok(!JSON.stringify(skipped).includes('unsafe raw body'))
    assert.equal(result.status, 'external-skip')
    assert.equal(f.page.listenerCount('response'), 0)
    assert.ok(f.contexts.every(c => c.closed))
    const req = {frame: () => ({page: () => f.page}), method: () => 'POST', url: () => origin + '/api/progress-position',
      postDataJSON: () => ({courseId: 3, lessonId: 7, positionSeconds: 4, capturedAt: 123})}
    assert.equal(f.scope.allows(req, f.page.context()), false)
    assert.equal(await f.scope.preparePlaybackDispatch({...req, url: () => 'https://www.youtube.com/youtubei/v1/player', allHeaders: async () => ({})}, f.page.context(), 'preview-drafts'), false)
  })
}

for (const options of [
  {playerSignal: 'UNPLAYABLE'}, {playerSignal: 'ERROR'}, {playerSignal: 'LOGIN_REQUIRED', signalUrl: 'https://foreign.invalid/youtubei/v1/player'},
  {playerSignal: 'LOGIN_REQUIRED', signalUrl: 'https://www.youtube.com/youtubei/v1/next'},
  {playerSignal: 'LOGIN_REQUIRED', signalUrl: 'http://www.youtube.com/youtubei/v1/player'},
  {playerSignal: 'LOGIN_REQUIRED', signalMethod: 'GET'}, {playerSignal: 'LOGIN_REQUIRED', signalHttp: 500},
  {playerSignal: 'LOGIN_REQUIRED', foreignFrame: true}, {playerSignal: 'LOGIN_REQUIRED', jsonFails: true},
]) {
  test(`unrelated/malformed player response still fails: ${JSON.stringify(options)}`, async () => {
    const f = fixture({...options, playbackFails: true})
    await assert.rejects(() => f.run(), /media condition failed/)
    assert.ok(!f.records.some(row => row.status === 'external-skip'))
    assert.equal(f.page.listenerCount('response'), 0)
    assert.ok(f.contexts.every(c => c.closed))
  })
}
for (const options of [{saveStatus: 403}, {badRestore: true}]) {
  test(`LOGIN_REQUIRED cannot hide later position failures: ${JSON.stringify(options)}`, async () => {
    const f = fixture({...options, playerSignal: 'LOGIN_REQUIRED'})
    await assert.rejects(() => f.run(), options.saveStatus ? /Progress save HTTP 403/ : /saved server position/)
    assert.ok(!f.records.some(row => row.status === 'external-skip'))
    assert.equal(f.page.listenerCount('response'), 0)
    assert.ok(f.contexts.every(c => c.closed))
  })
}

for (const laterStatus of ['ERROR', 'UNPLAYABLE', 'OK']) {
  for (const delay of [0, 15]) {
    test(`later ${laterStatus} supersedes LOGIN_REQUIRED even when older JSON is delayed ${delay}ms`, async () => {
      const f = fixture({playbackFails: true, playerSignals: [{status: 'LOGIN_REQUIRED', delay}, {status: laterStatus}]})
      await assert.rejects(() => f.run(), /media condition failed/)
      assert.ok(!f.records.some(row => row.status === 'external-skip'))
      assert.equal(f.page.listenerCount('response'), 0)
      assert.ok(f.contexts.every(c => c.closed))
    })
  }
}
test('LOGIN_REQUIRED cannot suppress media runtime errors', async () => {
  const f = fixture({playerSignal: 'LOGIN_REQUIRED', mediaRuntimeFails: true})
  await assert.rejects(() => f.run(), TypeError)
  assert.ok(!f.records.some(row => row.status === 'external-skip'))
  assert.equal(f.page.listenerCount('response'), 0)
  assert.ok(f.contexts.every(c => c.closed))
})
test('LOGIN_REQUIRED cannot suppress reporting errors, including timeout-named errors', async () => {
  const f = fixture({playerSignal: 'LOGIN_REQUIRED'})
  await assert.rejects(() => f.run({record: row => {
    if (row.name === 'draft video iframe activated') throw Object.assign(new Error('synthetic reporting failure'), {name: 'TimeoutError'})
  }}), /synthetic reporting failure/)
  assert.equal(f.page.listenerCount('response'), 0)
  assert.ok(f.contexts.every(c => c.closed))
})
