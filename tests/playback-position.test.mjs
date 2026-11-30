import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { AUTO_MARK_WATCHED_RATIO, autoMarkWatchedEnabled, normalizePositionSeconds, resumeSeconds } from '../progress/domain.ts'
import {
  AUTO_NEXT_SECONDS, autoNextPlan, autoNextReady, autoNextRemaining, CAPTURE_CLOCK_SKEW_MS,
  createPlaybackCaptureClock, nextCaptureTimestamp, normalizeCapturedAt, playbackSaveDue, PLAYBACK_SAVE_INTERVAL_MS,
  rememberPlaybackPosition,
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

test('captured timestamps accept ISO strings and epoch milliseconds', () => {
  const iso = '2026-11-30T06:45:00.000Z'
  assert.equal(normalizeCapturedAt(iso), iso)
  assert.equal(normalizeCapturedAt(Date.parse(iso)), iso)
  for (const value of ['', 'not-a-time', NaN, Infinity, null, undefined, {}, []]) {
    assert.equal(normalizeCapturedAt(value), null)
  }
})

test('the playback clock rebases a far-future first capture and stays monotonic', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  const serverNow = 50_000
  assert.equal(clock.capture(localNow), localNow)
  clock.sync(serverNow, localNow)
  assert.equal(clock.capture(localNow), serverNow + 1)
  assert.equal(clock.capture(localNow), serverNow + 2)
  // A delayed response with an older server sample must not move the offset.
  clock.sync(serverNow - 100, localNow + 200)
  assert.equal(clock.capture(localNow + 1_000), serverNow + 1_000)
})

test('learning the offset preserves the last capture when it is within the allowed skew', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  assert.equal(clock.capture(localNow), localNow)
  clock.sync(localNow - CAPTURE_CLOCK_SKEW_MS, localNow)
  assert.equal(clock.capture(localNow), localNow + 1)
  clock.sync(localNow, localNow + CAPTURE_CLOCK_SKEW_MS + 5_000)
  assert.equal(clock.capture(localNow + CAPTURE_CLOCK_SKEW_MS + 5_000), localNow + 2)
})

test('the position endpoint validates capturedAt and the write is capture-ordered', () => {
  const endpoint = source('progress/endpoints.ts')
  const postgres = source('progress/postgres.ts')
  const migration = source('migrations/20261130_064500_lesson_playback_position.ts')
  assert.match(endpoint, /normalizeCapturedAt\(data\?\.capturedAt\)/)
  assert.match(endpoint, /capturedAt === null/)
  assert.match(postgres, /Date\.parse\(captured\) > serverNow \+ CAPTURE_CLOCK_SKEW_MS\) return storedPosition\(\)/)
  assert.match(postgres, /last_position_captured_at IS NULL/)
  assert.match(postgres, /excluded\.last_position_captured_at > lesson_progress\.last_position_captured_at/)
  assert.match(migration, /ADD COLUMN "last_position_captured_at" timestamptz/)
  assert.match(migration, /DROP COLUMN "last_position_captured_at"/)
  assert.match(migration, /DROP COLUMN "last_position_seconds"/)
})

test('capture timestamps stay strictly increasing for saves in the same millisecond', () => {
  assert.equal(nextCaptureTimestamp(null, 1_000), 1_000)
  assert.equal(nextCaptureTimestamp(1_000, 2_000), 2_000)
  assert.equal(nextCaptureTimestamp(2_000, 2_000), 2_001)
  assert.equal(nextCaptureTimestamp(2_000, 1_500), 2_001)
})

test('remembering a playback position replaces only that lesson', () => {
  const initial = {1: 20, 2: 40}
  assert.deepEqual(rememberPlaybackPosition(initial, 2, 90), {1: 20, 2: 90})
  assert.equal(rememberPlaybackPosition(initial, 1, 20), initial)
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

test('video course keeps the newest captured position for a player remount', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(video, /const \[savedPositions, setSavedPositions\] = useState\(playbackSeconds\)/)
  assert.match(video, /onPosition=\{\(lessonId, seconds\) => setSavedPositions\(current => rememberPlaybackPosition\(current, lessonId, seconds\)\)\}/)
  assert.match(video, /startSeconds=\{savedPositions\[selected\.id\] \?\? 0\}/)
  assert.match(player, /onPositionRef\.current\(lessonId, seconds\)/)
  assert.match(video, /const \[captureClock\] = useState\(createPlaybackCaptureClock\)/)
  assert.match(player, /captureClock\.capture\(now\)/)
  assert.match(player, /captureClock\.sync\(result\.serverNow, Date\.now\(\)\)/)
  assert.match(player, /body: JSON\.stringify\(\{courseId, lessonId, positionSeconds: seconds, capturedAt\}\)/)
})

test('the player times out, clears the cached API promise and falls back with resume', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(player, /API_LOAD_TIMEOUT_MS = 9_000/)
  assert.match(player, /setTimeout\(\(\) => settle\(new Error\('YouTube IFrame API timed out'\)\), API_LOAD_TIMEOUT_MS\)/)
  assert.match(player, /apiPromise = null/)
  assert.match(player, /script\?\.remove\(\)/)
  assert.match(player, /setFallback\(true\)/)
  assert.match(player, /component="iframe"/)
  assert.match(player, /youtube-nocookie\.com\/embed/)
  assert.match(player, /autoplay=1&playsinline=1/)
  assert.match(player, /referrerPolicy="strict-origin-when-cross-origin"/)
  assert.match(player, /allow="autoplay; encrypted-media; picture-in-picture; fullscreen"/)
  assert.match(player, /const fallbackStart = resumeSeconds\(startSeconds\)/)
  const fallbackSrc = player.match(/const fallbackSrc = `([^`]+)`/)?.[1] ?? ''
  assert.ok(fallbackSrc, 'the fallback embed URL is present')
  assert.match(player, /fallbackStart > 0 \? `&start=\$\{fallbackStart\}` : ''/,
    'the fallback embed resumes from a saved position')
  assert.doesNotMatch(player, /start=0/, 'a zero resume position omits the start parameter')
})

test('the auto-next overlay is a nonmodal, cancellable dialog that restores focus', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /role="dialog" aria-labelledby=\{`\$\{uid\}-auto-next`\}/)
  assert.doesNotMatch(video, /aria-modal=\{true\} aria-labelledby=\{`\$\{uid\}-auto-next`\}/)
  assert.match(video, /aria-live="polite" aria-atomic="true"/)
  assert.match(video, /document\.addEventListener\('keydown', onKeyDown\)/)
  assert.match(video, /document\.removeEventListener\('keydown', onKeyDown\)/)
  assert.match(video, /event\.key (?:===|!==) 'Escape'/)
  assert.match(video, /cancelAutoNext\.current\?\.focus\(\)/)
  assert.match(video, /ref=\{cancelAutoNext\}/)
  assert.match(video, /const nextLessonButton = useRef<HTMLButtonElement>\(null\)/)
  assert.match(video, /ref=\{nextLessonButton\}/)
  assert.match(video, /\(nextLessonButton\.current \?\? playerHeading\.current\)\?\.focus\(\)/)
  assert.match(video, /color: 'var\(--ink\)'/)
  assert.match(video, /var\(--tds-focus-ring, #936513\)/)
  assert.match(video, /minHeight: 44/)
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
