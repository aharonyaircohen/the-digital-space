import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { AUTO_MARK_WATCHED_RATIO, autoMarkWatchedEnabled, normalizePositionSeconds, resumeSeconds } from '../progress/domain.ts'
import {
  AUTO_NEXT_SECONDS, autoNextPlan, autoNextReady, autoNextRemaining, playbackSaveDue, PLAYBACK_SAVE_INTERVAL_MS,
} from '../progress/playback.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('playback positions are whole seconds within twelve hours', () => {
  assert.equal(normalizePositionSeconds(0), 0)
  assert.equal(normalizePositionSeconds(42), 42)
  assert.equal(normalizePositionSeconds(43_200), 43_200)
  for (const value of [-1, 1.5, 43_201, NaN, Infinity, '10', null, undefined]) {
    assert.equal(normalizePositionSeconds(value), null)
  }
})

test('resume resets near the end and ignores missing positions', () => {
  assert.equal(resumeSeconds(undefined, 600), 0)
  assert.equal(resumeSeconds(0, 600), 0)
  assert.equal(resumeSeconds(-1, 600), 0)
  assert.equal(resumeSeconds(120, 600), 120)
  assert.equal(resumeSeconds(120), 120)
  assert.equal(resumeSeconds(596, 600), 0)
  assert.equal(resumeSeconds(600, 600), 0)
  assert.equal(resumeSeconds(610, 600), 0)
  assert.equal(resumeSeconds(120, 0), 120)
  assert.equal(resumeSeconds(120, NaN), 120)
})

test('auto-mark watched at a ratio stays disabled', () => {
  assert.equal(AUTO_MARK_WATCHED_RATIO, 0)
  assert.equal(autoMarkWatchedEnabled(), false)
})

test('position saves are throttled to one per interval while playing', () => {
  assert.equal(PLAYBACK_SAVE_INTERVAL_MS, 10_000)
  assert.equal(playbackSaveDue(null, 1_000), true)
  assert.equal(playbackSaveDue(1_000, 10_999), false)
  assert.equal(playbackSaveDue(1_000, 11_000), true)
  assert.equal(playbackSaveDue(1_000, 15_000, 5_000), true)
})

test('auto-next waits six seconds, can be cancelled, and advances at the deadline', () => {
  const now = 1_000_000
  const plan = autoNextPlan(true, now)
  assert.deepEqual(plan, {deadline: now + AUTO_NEXT_SECONDS * 1000})
  assert.equal(AUTO_NEXT_SECONDS, 6)
  assert.equal(autoNextRemaining(plan.deadline, now), 6)
  assert.equal(autoNextRemaining(plan.deadline, plan.deadline - 1), 1)
  assert.equal(autoNextRemaining(plan.deadline, plan.deadline), 0)
  assert.equal(autoNextReady(plan.deadline, plan.deadline - 1, false), false)
  assert.equal(autoNextReady(plan.deadline, plan.deadline, false), true)
  assert.equal(autoNextReady(plan.deadline, plan.deadline, true), false)
  assert.equal(autoNextPlan(false, now), null)
})

test('the video player uses the IFrame API and posts throttled positions', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(player, /https:\/\/www\.youtube\.com\/iframe_api/)
  assert.match(player, /new YT\.Player/)
  assert.match(player, /youtube-nocookie\.com/)
  assert.match(player, /enablejsapi: 1/)
  assert.match(player, /playsinline: 1/)
  assert.match(player, /hl: 'he'/)
  assert.match(player, /\/api\/progress-position/)
  assert.match(player, /playbackSaveDue/)
  assert.match(player, /pagehide/)
  assert.match(player, /visibilitychange/)
  assert.match(player, /instance\?\.destroy\(\)/)
  assert.match(player, /resumeSeconds\(startRef\.current, instance\?\.getDuration\(\)\)/)

  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /<YouTubePlayer/)
  assert.match(video, /לשיעור הבא/)
  assert.match(video, /השיעור הבא ייפתח בעוד \{autoNextLeft\} שניות/)
  assert.match(video, />ביטול</)
  assert.match(video, /prefers-reduced-motion: reduce/)
  assert.doesNotMatch(video, /component="iframe"/)
})

test('document lessons and the outline do not load the player or save positions', () => {
  for (const file of [
    'app/(learner)/_components/lesson-outline.tsx',
    'app/(learner)/_components/lesson-progress.tsx',
    'app/(learner)/learn/[courseId]/[lessonId]/page.tsx',
  ]) {
    const text = source(file)
    assert.doesNotMatch(text, /iframe_api|YT\.Player|progress-position/)
  }
})
