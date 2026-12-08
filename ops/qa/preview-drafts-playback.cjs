'use strict'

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

async function activatePlayer(page) {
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
  await frame.locator('video').waitFor({state: 'attached', timeout: 30000})
  return {frame, src}
}

async function mediaState(frame) {
  return frame.evaluate(() => {
    const video = document.querySelector('video')
    return video ? {time: video.currentTime, paused: video.paused} : null
  })
}

async function exercisePreviewPlayback({page, origin, courseId, lessonId, report}) {
  const fixture = {origin, courseId, lessonId}
  const {frame} = await activatePlayer(page)
  report('draft video iframe activated', true, 'Real YouTube iframe appeared after activation')
  const initial = await mediaState(frame)
  if (!initial) throw new Error('Real YouTube media unavailable')
  if (initial.paused) await frame.locator('.ytp-play-button').click({timeout: 15000})
  await frame.waitForFunction(start => {
    const video = document.querySelector('video')
    return video && !video.paused && video.currentTime >= Math.max(2, start + 2)
  }, initial.time, {timeout: 45000})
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
