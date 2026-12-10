'use strict'
// Read-only coverage for an existing staging fixture; never manufactures progress.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { captureMaskedScreenshot } = require('./visual-baseline-masking.cjs')

const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const LESSON_PATH = '/learn/3?lesson=7'

function expectedSavedPosition(env, offline) {
  const value = env.KOD_RESUME_EXPECTED_POSITION_SECONDS
  if (value === undefined) return null
  assert.equal(env.TARGET, 'staging', 'saved-position coverage requires staging')
  assert.equal(new URL(env.BASE_URL).origin, STAGING_ORIGIN, 'fixed staging origin required')
  assert.equal(offline, false, 'saved-position coverage requires an existing live fixture')
  assert.match(value, /^[1-9]\d*$/, 'expected position must be a positive whole number')
  const seconds = Number(value)
  assert.ok(Number.isSafeInteger(seconds) && seconds <= 43200, 'expected position exceeds player limit')
  return seconds
}

function savedLabel(seconds) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds % 3600 / 60)
  const remainder = String(seconds % 60).padStart(2, '0')
  const time = hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`
  return `להמשיך: QA 1 · מ-${time}`
}

function assertSavedCard(label, href, pathname, seconds) {
  assert.equal(label.replace(/\s+/g, ' ').trim(), savedLabel(seconds), 'saved lesson/time label differs')
  assert.ok(['/learn', '/learn/3'].includes(pathname), 'unexpected card page')
  if (pathname === '/learn') assert.equal(href, LESSON_PATH, 'library resume href differs')
}

function assertSavedLanding(destination, playerSrc, seconds) {
  const landing = new URL(destination)
  assert.equal(landing.origin, STAGING_ORIGIN)
  assert.equal(landing.pathname, '/learn/3')
  assert.equal(landing.searchParams.get('lesson'), '7', 'landing selected wrong lesson')
  const player = new URL(playerSrc)
  assert.ok(['https://www.youtube.com', 'https://www.youtube-nocookie.com'].includes(player.origin), 'unexpected player origin')
  assert.equal(player.pathname, '/embed/M7lc1UVf-VE', 'landing selected wrong video')
  assert.equal(player.searchParams.get('start'), String(seconds), 'player did not receive saved server position')
}

async function checkSavedPosition({ page, pathname, seconds, width, mode, outDir, email }) {
  const labels = page.getByText(/^להמשיך:/)
  assert.equal(await labels.count(), 1, 'expected exactly one saved-position card')
  const label = await labels.innerText()
  const control = pathname === '/learn'
    ? page.getByRole('link', { name: /^המשך מאיפה שעצרתי:/ })
    : page.getByRole('button', { name: savedLabel(seconds), exact: true })
  assert.equal(await control.count(), 1, 'expected exactly one continue control')
  const href = pathname === '/learn' ? await control.getAttribute('href') : null
  assertSavedCard(label, href, pathname, seconds)
  await control.click()
  await page.waitForURL(url => url.origin === STAGING_ORIGIN && url.pathname === '/learn/3' && url.searchParams.get('lesson') === '7')
  const iframe = page.locator('iframe[title^="נגן וידאו:"]')
  if (!await iframe.count()) await page.getByRole('button', { name: /לצפייה בשיעור/ }).click()
  await iframe.waitFor({ state: 'visible', timeout: 30000 })
  assertSavedLanding(page.url(), await iframe.getAttribute('src'), seconds)
  const shot = `saved-landing-${width}-${mode}-${pathname === '/learn' ? 'library' : 'course'}.png`
  const capture = await captureMaskedScreenshot(page, { fullPage: true, sensitiveValues: [email] })
  fs.writeFileSync(path.join(outDir, shot), capture.bytes)
  return { courseId: 3, lessonId: 7, positionSeconds: seconds, href, selectedLesson: true,
    serverFedStart: true, shot, masking: capture.masking,
    media: 'Real iframe/start checked; external YouTube media playback is not asserted' }
}

module.exports = { expectedSavedPosition, savedLabel, assertSavedCard, assertSavedLanding, checkSavedPosition }
