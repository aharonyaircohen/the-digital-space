import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { test } from 'node:test'
const require = createRequire(import.meta.url)
const { expectedSavedPosition, savedLabel, assertSavedCard, assertSavedLanding, checkSavedPosition } = require('../ops/qa/resume-saved-position.cjs')
const origin = 'https://course-hub-private-preview.onrender.com'
const env = { TARGET: 'staging', BASE_URL: origin, KOD_RESUME_EXPECTED_POSITION_SECONDS: '83' }
const video = 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=83'

test('existing saved-position coverage is opt-in and confined to live staging', () => {
  assert.equal(expectedSavedPosition({}, true), null)
  assert.equal(expectedSavedPosition(env, false), 83)
  for (const value of ['', '0', '-1', '1.5', '83x', '083', '43201', '9007199254740993']) {
    assert.throws(() => expectedSavedPosition({ ...env, KOD_RESUME_EXPECTED_POSITION_SECONDS: value }, false))
  }
  assert.throws(() => expectedSavedPosition(env, true))
  assert.throws(() => expectedSavedPosition({ ...env, TARGET: 'prod' }, false))
  assert.throws(() => expectedSavedPosition({ ...env, BASE_URL: 'https://other.invalid' }, false))
})

test('saved card requires exact lesson, time and library href', () => {
  assert.equal(savedLabel(83), 'להמשיך: QA 1 · מ-1:23')
  assert.equal(savedLabel(3601), 'להמשיך: QA 1 · מ-1:00:01')
  assertSavedCard(savedLabel(83), '/learn/3?lesson=7', '/learn', 83)
  assertSavedCard(savedLabel(83), null, '/learn/3', 83)
  for (const label of ['להמשיך: QA 2 · מ-1:23', savedLabel(84)]) {
    assert.throws(() => assertSavedCard(label, '/learn/3?lesson=7', '/learn', 83))
  }
  for (const href of [null, '/learn/3', '/learn/3?lesson=8', 'https://other.invalid/learn/3?lesson=7']) {
    assert.throws(() => assertSavedCard(savedLabel(83), href, '/learn', 83))
  }
})

test('landing requires selected course/lesson and exact server-fed video start', () => {
  assertSavedLanding(origin + '/learn/3?lesson=7', video, 83)
  for (const url of [origin + '/learn/2?lesson=7', origin + '/learn/3?lesson=8', origin + '/learn/3', 'https://other.invalid/learn/3?lesson=7']) {
    assert.throws(() => assertSavedLanding(url, video, 83))
  }
  for (const src of [video.replace('83', '84'), video.replace('83', '083'), video.replace('?start=83', ''), video.replace('M7lc1UVf-VE', 'aqz-KE-bpKQ'), video.replace('www.youtube-nocookie.com', 'other.invalid')]) {
    assert.throws(() => assertSavedLanding(origin + '/learn/3?lesson=7', src, 83))
  }
})

test('missing saved card fails before activation, screenshots or writes', async () => {
  let activated = false
  const page = { getByText: () => ({ count: async () => 0 }), getByRole: () => { activated = true } }
  await assert.rejects(checkSavedPosition({ page, pathname: '/learn', seconds: 83 }), /exactly one saved-position card/)
  assert.equal(activated, false)
})
