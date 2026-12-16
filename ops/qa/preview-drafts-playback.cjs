'use strict'

const EXTERNAL_REASON = 'YouTube player LOGIN_REQUIRED; playback, position save and restore remain unverified'
const PLAYBACK_CHECKS = ['draft video playback advances', 'draft progress saved', 'draft progress restored']
class ExternalPlaybackUnavailable extends Error {}
const PLAYER = 'iframe[title^="נגן וידאו:"]'

function progressBody(request, origin, pathname, courseId, lessonId) {
  try {
    const url = new URL(request.url())
    if (request.method() !== 'POST' || url.origin !== origin || url.pathname !== pathname) return null
    const data = request.postDataJSON()
    return data.courseId === Number(courseId) && data.lessonId === Number(lessonId) ? data : null
  } catch { return null }
}

// Register before the UI action, correlate its own response, and always remove
// the listener/timer (including when activation or navigation fails).
async function withProgressResponse(page, {origin, pathname, courseId, lessonId, accepts = () => true}, action) {
  let listener, timer
  const received = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Progress response timeout: ${pathname}`)), 30000)
    listener = response => {
      const body = progressBody(response.request(), origin, pathname, courseId, lessonId)
      if (body && accepts(body)) resolve({response, body})
    }
    page.on('response', listener)
  })
  // Attach rejection handling immediately, even while the UI action is pending.
  const outcome = received.then(value => ({value}), error => ({error}))
  try {
    await action()
    const result = await outcome
    if (result.error) throw result.error
    if (!result.value.response.ok()) throw new Error(`Progress save HTTP ${result.value.response.status()}`)
    return {body: result.value.body, data: await result.value.response.json()}
  } finally {
    clearTimeout(timer)
    page.off('response', listener)
  }
}

async function activatePlayer(page, onFrame = () => {}, waitForMedia = action => action()) {
  const iframe = page.locator(PLAYER)
  if (!await iframe.count()) await page.getByRole('button', {name: /לצפייה בשיעור/}).click({timeout: 15000})
  await iframe.waitFor({state: 'visible', timeout: 30000})
  const src = new URL(await iframe.getAttribute('src'))
  if (!['https://www.youtube-nocookie.com', 'https://www.youtube.com'].includes(src.origin) || !src.pathname.startsWith('/embed/')) {
    throw new Error('Expected real YouTube embed')
  }
  const handle = await iframe.elementHandle()
  const frame = await handle.contentFrame()
  if (!frame) throw new Error('YouTube frame unavailable')
  onFrame(frame)
  await waitForMedia(() => frame.locator('video').waitFor({state: 'attached', timeout: 30000}))
  return {frame, src}
}

async function mediaState(frame) {
  return frame.evaluate(() => {
    const video = document.querySelector('video')
    return video ? {time: video.currentTime, paused: video.paused} : null
  })
}

// Observe only the selected real embed's player API. Keep raw response content
// out of evidence, and bound JSON completion if a response body never finishes.
function observeLoginRequired(page) {
  const pending = new Set(), states = new Map()
  let sequence = 0
  let selectedFrame, closed = false
  const listener = response => {
    try {
      const request = response.request(), url = new URL(request.url())
      if (request.method() !== 'POST' || url.protocol !== 'https:' || url.port || url.username || url.password ||
          !['www.youtube.com', 'www.youtube-nocookie.com'].includes(url.hostname) || url.pathname !== '/youtubei/v1/player') return
      const frame = request.frame()
      // Response arrival order wins over asynchronous body completion. Any newer
      // response, including HTTP/JSON errors, invalidates the previous refusal.
      const current = {sequence: ++sequence, status: null}
      states.set(frame, current)
      if (!response.ok()) return
      const task = Promise.resolve().then(() => response.json()).then(data => {
        if (!closed && states.get(frame) === current) current.status = data?.playabilityStatus?.status
      }).catch(() => {}).finally(() => pending.delete(task))
      pending.add(task)
    } catch { /* Unusable response metadata cannot authorize an external skip. */ }
  }
  page.on('response', listener)
  return {
    select: frame => {selectedFrame = frame},
    async refused() {
      let timer
      try {
        await Promise.race([Promise.all([...pending]), new Promise(resolve => {timer = setTimeout(resolve, 3000)})])
        return Boolean(selectedFrame && states.get(selectedFrame)?.status === 'LOGIN_REQUIRED')
      } finally {clearTimeout(timer)}
    },
    close() {closed = true; page.off('response', listener); states.clear(); pending.clear()},
  }
}

async function exercisePreviewPlayback({page, origin, courseId, lessonId, report}) {
  const fixture = {origin, courseId, lessonId}
  const observer = observeLoginRequired(page)
  // Convert only a player's expected readiness/control/advance timeout. Runtime,
  // reporting, activation/navigation and application save/restore errors propagate.
  const waitForInitialPlayer = async action => {
    try {return await action()} catch (error) {
      if (error?.name === 'TimeoutError' && await observer.refused()) throw new ExternalPlaybackUnavailable(EXTERNAL_REASON)
      throw error
    }
  }
  let frame
  try {
    try {
      ;({frame} = await activatePlayer(page, observer.select, waitForInitialPlayer))
      report('draft video iframe activated', true, 'Real YouTube iframe appeared after activation')
      const initial = await mediaState(frame)
      if (!initial) throw new Error('Real YouTube media unavailable')
      if (initial.paused) await waitForInitialPlayer(() => frame.locator('.ytp-play-button').click({timeout: 15000}))
      await waitForInitialPlayer(() => frame.waitForFunction(start => {
        const video = document.querySelector('video')
        return video && !video.paused && video.currentTime >= Math.max(2, start + 2)
      }, initial.time, {timeout: 45000}))
    } catch (error) {
      if (!(error instanceof ExternalPlaybackUnavailable)) throw error
      for (const name of PLAYBACK_CHECKS) report(name, null, EXTERNAL_REASON, 'external-skip')
      return {status: 'external-skip', reason: EXTERNAL_REASON}
    }
  } finally {observer.close()}
  report('draft video playback advances', true, 'Real media advanced by at least two seconds')
  const beforePause = await mediaState(frame)
  const saved = await withProgressResponse(page, {
    ...fixture, pathname: '/api/progress-position',
    accepts: body => body.positionSeconds >= 2 && Math.abs(body.positionSeconds - beforePause.time) <= 3,
  }, async () => {
    await frame.locator('.ytp-play-button').click({timeout: 15000})
    await frame.waitForFunction(() => document.querySelector('video')?.paused === true, null, {timeout: 10000})
  })
  const seconds = saved.body.positionSeconds
  if (saved.data.lastPositionSeconds !== seconds) throw new Error('Server did not persist the captured playback position')
  report('draft progress saved', true, `Selected lesson persisted positionSeconds=${seconds}`)

  await withProgressResponse(page, {...fixture, pathname: '/api/progress-action', accepts: body => body.action === 'view'},
    () => page.reload({waitUntil: 'networkidle', timeout: 60000}))
  const restored = await activatePlayer(page)
  // A fresh document obtains playerVars.start from server-rendered progress;
  // this guards against mistaking a client-only position for persisted state.
  const start = Number(restored.src.searchParams.get('start'))
  if (!restored.src.searchParams.has('start') || Math.abs(start - seconds) > 1) throw new Error('Reloaded player did not receive saved server position')
  await restored.frame.waitForFunction(expected => {
    const video = document.querySelector('video')
    return video && video.currentTime >= expected - 2 && video.currentTime <= expected + 10
  }, seconds, {timeout: 30000})
  const state = await mediaState(restored.frame)
  if (!state.paused) await restored.frame.locator('.ytp-play-button').click({timeout: 15000})
  report('draft progress restored', true, `Fresh document and real media resumed at saved positionSeconds=${seconds}`)
}

module.exports = {withProgressResponse, activatePlayer, exercisePreviewPlayback}
