import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  AUTO_MARK_WATCHED_RATIO, autoMarkWatchedEnabled, normalizePositionSeconds,
  persistedPositionSeconds, resumePositionReached, resumeSeconds,
} from '../progress/domain.ts'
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
  const cap1 = clock.capture(localNow)
  assert.equal(cap1, localNow)
  clock.sync(serverNow, localNow, null, cap1)
  assert.equal(clock.capture(localNow), serverNow + 1)
  assert.equal(clock.capture(localNow), serverNow + 2)
  // A delayed response with an older server sample must not move the offset.
  clock.sync(serverNow - 100, localNow + 200, null, serverNow + 2)
  assert.equal(clock.capture(localNow + 1_000), serverNow + 1_000)
})

test('learning the offset preserves the last capture when it is within the allowed skew', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  const cap1 = clock.capture(localNow)
  assert.equal(cap1, localNow)
  clock.sync(localNow - CAPTURE_CLOCK_SKEW_MS, localNow, null, cap1)
  assert.equal(clock.capture(localNow), localNow + 1)
  const cap2 = clock.capture(localNow + CAPTURE_CLOCK_SKEW_MS + 5_000)
  // cap2 should be > cap1 (monotonic)
  assert.ok(cap2 > cap1, 'captures must stay monotonic')
  clock.sync(localNow, localNow + CAPTURE_CLOCK_SKEW_MS + 5_000, null, cap2)
  const cap3 = clock.capture(localNow + CAPTURE_CLOCK_SKEW_MS + 5_000)
  // After sync, captures must continue to be monotonic
  assert.ok(cap3 > cap2, 'captures must stay monotonic after sync')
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
  assert.match(player, /captureClock\.sync\(result\.serverNow, Date\.now\(\), result\.persistedCapturedAt, capturedAt\)/)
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

test('the playback clock recovers after a rejected future capture post-first-sync', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  const serverNow = 100_000
  const serverNowIso = new Date(serverNow).toISOString()
  const serverNowPlus10kIso = new Date(serverNow + 10_000).toISOString()

  // First capture and sync (initial calibration)
  const cap1 = clock.capture(localNow)
  assert.equal(cap1, localNow)
  clock.sync(serverNow, localNow, serverNowIso, cap1)
  // After first sync, clock is calibrated
  assert.equal(clock.capture(localNow), serverNow + 1)

  // Simulate a ~60s local clock jump forward (e.g., system sleep/wake or tab background)
  const jumpedLocalNow = localNow + 60_000
  const cap2 = clock.capture(jumpedLocalNow)
  // This capture is ~60s ahead of serverNow; server will reject it (CAPTURE_CLOCK_SKEW_MS = 30s)

  // Client receives serverNow in response and calls sync. The last accepted
  // capture was serverNow, so recovery must land on that floor, not on the
  // rejected 160000 value.
  clock.sync(serverNow, jumpedLocalNow, serverNowIso, cap2)
  const nextCapture = clock.capture(jumpedLocalNow)
  assert.equal(nextCapture, serverNow + 1)
  const laterCapture = clock.capture(jumpedLocalNow + 1_000)
  assert.equal(laterCapture, serverNow + 1_000)

  // After another sync with advanced server time, captures continue correctly
  const cap3 = clock.capture(jumpedLocalNow + 10_000)
  clock.sync(serverNow + 10_000, jumpedLocalNow + 10_000, serverNowPlus10kIso, cap3)
  const afterSyncCapture = clock.capture(jumpedLocalNow + 11_000)
  assert.ok(afterSyncCapture > laterCapture, 'captures must stay ordered after subsequent sync')
})

test('recovery keeps the last accepted capture as the floor, not a rejected future capture', () => {
  const clock = createPlaybackCaptureClock()
  const cap125kIso = new Date(125_000).toISOString()
  const cap125k1Iso = new Date(125_001).toISOString()

  // A capture 25s ahead of the server is still inside the allowed skew and is accepted.
  const cap1 = clock.capture(125_000)
  assert.equal(cap1, 125_000)
  clock.sync(100_000, 125_000, cap125kIso, cap1)

  // After a local clock jump the next capture is 65s ahead of the server and is rejected.
  const cap2 = clock.capture(190_000)
  assert.equal(cap2, 165_000)
  assert.ok(165_000 > 100_000 + CAPTURE_CLOCK_SKEW_MS)

  // The rejected response carries an advanced (but still lagging) server clock.
  // Recovery must not rebase to 101000 or the next save would be stuck below 125000.
  clock.sync(101_000, 190_000, cap125kIso, cap2)
  assert.equal(clock.capture(190_000), 125_001)
  assert.equal(clock.capture(190_001), 125_002)

  // A later accepted capture raises the floor, while a later sync keeps captures ordered.
  const cap3 = clock.capture(200_000)
  clock.sync(110_000, 200_000, cap125k1Iso, cap3)
  assert.ok(clock.capture(200_000) > 125_002)
})

test('the player adds a readiness timeout and onError handler', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // Player readiness timeout constant
  assert.match(player, /PLAYER_READY_TIMEOUT_MS = 10_000/)
  // Timeout is set after player construction
  assert.match(player, /playerReadyTimeout = setTimeout\(\(\) => \{/)
  assert.match(player, /PLAYER_READY_TIMEOUT_MS\)/)
  // A synchronous onReady (or a failed player) prevents arming a stale timeout,
  // and a timeout that already fired cannot fall back on a ready/disposed player.
  assert.match(player, /if \(!playerReady && !failed\) \{[\s\S]*?playerReadyTimeout = setTimeout/)
  assert.match(player, /if \(disposed \|\| failed \|\| playerReady\) return/)
  // Timeout is cleared on onReady
  assert.match(player, /onReady: \(\) => \{[\s\S]*?if \(playerReadyTimeout\) \{ clearTimeout\(playerReadyTimeout\)/)
  // onError handler exists and clears timeout and shows fallback
  assert.match(player, /onError: \(\) => \{[\s\S]*?if \(playerReadyTimeout\) \{ clearTimeout\(playerReadyTimeout\)/)
  assert.match(player, /onError: \(\) => \{[\s\S]*?showFallback\(\)/)
  // Timeout is cleared on cleanup
  assert.match(player, /if \(playerReadyTimeout\) \{ clearTimeout\(playerReadyTimeout\)/)
  // YouTube event types include onError
  assert.match(player, /onError\?: \(event: YouTubeErrorEvent\) => void/)
})

test('the save helper only flushes when the resume position has settled', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // tryGetCurrentTime helper handles missing/non-finite/throwing getCurrentTime
  assert.match(player, /function tryGetCurrentTime\(\): number \| null \{/)
  assert.match(player, /typeof value !== 'number' \|\| !Number\.isFinite\(value\)\) return null/)
  assert.match(player, /catch \{[\s\S]*?return null[\s\S]*?\}/)
  // Saves are gated on API readiness AND the completed initial resume seek.
  assert.match(player, /if \(disposed \|\| failed \|\| !instance \|\| !playerReady \|\| !positionSettled\) return/)
  // save uses tryGetCurrentTime and returns early if null
  assert.match(player, /const currentTime = tryGetCurrentTime\(\)/)
  assert.match(player, /if \(currentTime === null\) return/)
  // The flush saves the same persisted whole-second value used by startup checks.
  assert.match(player, /const seconds = persistedPositionSeconds\(currentTime\)/)
  // A cleanup flush must not fire while the resume seek is still pending.
  assert.match(player, /if \(!failed && playerReady && positionSettled\) save\(true\)/)
  assert.doesNotMatch(player, /if \(playerReady\) save\(true\)/)
  // onReady reports API readiness but does not enable saves on its own.
  assert.match(player, /playerReady = true/)
})

test('the player gates saves until the initial resume seek settles', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(player, /const RESUME_SETTLE_MS = 1_500/)
  assert.match(player, /let positionSettled = false/)
  assert.match(player, /let seekPending = false/)
  // onReady decides from the same persisted whole-second value as the flush.
  assert.match(player, /const persisted = current === null \? null : persistedPositionSeconds\(current\)/)
  assert.match(player, /const needsSeek = !resumePositionReached\(persisted, start\)/)
  assert.match(player, /if \(needsSeek\) instance\?\.seekTo\(start, true\)/)
  assert.match(player, /if \(needsSeek\) \{[\s\S]*?seekPending = true[\s\S]*?positionSettled = false[\s\S]*?armResumeSettle\(\)/)
  assert.doesNotMatch(player, /current <= 0 \|\| current < start - 1/)
  assert.match(player, /if \(seekPending && resumeReached\(\)\) settleResume\(\)/)
  // armResumeSettle settles only when the seek actually landed (resumeReached).
  assert.match(player, /if \(resumeReached\(\)\) \{[\s\S]*?settleResume\(\)[\s\S]*?return[\s\S]*?\}/)
  // An unavailable getCurrentTime cannot settle or open the zero-save gate; it
  // primes bounded recovery so the interval can settle once time is readable.
  assert.match(player, /if \(current === null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true[\s\S]*?lastSeenTime = null[\s\S]*?advancingTicks = 0[\s\S]*?\}[\s\S]*?return[\s\S]*?\}/)
  assert.doesNotMatch(player, /current === null && playingOrPaused/)
  // With concrete time, bounded recovery still applies while playing/paused.
  assert.match(player, /if \(playingOrPaused && current !== null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true/)
  // Every flush path goes through the gate, including pagehide and pause.
  assert.match(player, /const flush = \(\) => save\(true\)/)
  assert.match(player, /if \(document\.visibilityState === 'hidden'\) flush\(\)/)
  assert.match(player, /if \(event\.data === YT\.PlayerState\.PAUSED \|\| event\.data === YT\.PlayerState\.ENDED\) save\(true\)/)
})

test('fallback destroys the player, stops timers, and ignores late callbacks', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(player, /const showFallback = \(\) => \{[\s\S]*?clearSettleTimer\(\)[\s\S]*?stopTimer\(\)[\s\S]*?instance\?\.destroy\(\)[\s\S]*?instance = undefined[\s\S]*?setFallback\(true\)/)
  assert.match(player, /onReady: \(\) => \{[\s\S]*?if \(disposed \|\| failed\) return/)
  assert.match(player, /onError: \(\) => \{[\s\S]*?if \(disposed \|\| failed\) return/)
  assert.match(player, /onStateChange: event => \{[\s\S]*?if \(disposed \|\| failed\) return/)
  // Neither auto-next nor onPlaying may fire from a late callback after fallback.
  assert.match(player, /onStateChange: event => \{[\s\S]*?if \(disposed \|\| failed\) return[\s\S]*?onPlayingRef\.current\?\.\(\)/)
  assert.match(player, /onStateChange: event => \{[\s\S]*?if \(disposed \|\| failed\) return[\s\S]*?onEndedRef\.current\(\)/)
  assert.match(player, /if \(disposed \|\| failed \|\| !instance \|\| !playerReady \|\| !positionSettled\) return/)
})

test('video course cancels auto-next on PLAYING only when an overlay is pending', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // YouTubePlayer accepts onPlaying prop
  assert.match(player, /onPlaying\?: \(\) => void/)
  // onPlayingRef is kept in sync
  assert.match(player, /const onPlayingRef = useRef\(onPlaying\)/)
  assert.match(player, /useEffect\(\(\) => \{ onPlayingRef\.current = onPlaying \}, \[onPlaying\]\)/)
  // onStateChange calls onPlayingRef.current when PLAYING
  assert.match(player, /onPlayingRef\.current\?\.\(\)/)
  // video-course passes a guarded handler, not the unconditional cancel, as onPlaying
  assert.match(video, /onPlaying=\{cancelAutoNextIfPending\}/)
  assert.doesNotMatch(video, /onPlaying=\{cancelAutoNextAndRestoreFocus\}/)
  assert.match(video, /const cancelAutoNextIfPending = useCallback\(\(\) => \{[\s\S]*?if \(autoNext\) cancelAutoNextAndRestoreFocus\(\)/)
})

test('the player opens saves after bounded recovery when seek never lands but playback advances', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // armResumeSettle starts a bounded recovery when seekPending and playingOrPaused with concrete time
  assert.match(player, /if \(playingOrPaused && current !== null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true/)
  // trackAdvancement increments advancingTicks on increasing currentTime
  assert.match(player, /const trackAdvancement = \(current: number\) => \{[\s\S]*?if \(lastSeenTime !== null && current > lastSeenTime\) \{[\s\S]*?advancingTicks\+\+[\s\S]*?if \(advancingTicks >= ADVANCING_TICKS_REQUIRED\) \{[\s\S]*?settleResume\(\)/)
  // ADVANCING_TICKS_REQUIRED is 2
  assert.match(player, /const ADVANCING_TICKS_REQUIRED = 2/)
  // PLAYING_ADVANCE_TIMEOUT_MS provides a time-based fallback
  assert.match(player, /const PLAYING_ADVANCE_TIMEOUT_MS = 5_000/)
  // The interval calls trackAdvancement when seekPending
  assert.match(player, /if \(seekPending\) \{[\s\S]*?if \(resumeReached\(\)\) settleResume\(\)[\s\S]*?else \{[\s\S]*?const current = tryGetCurrentTime\(\)[\s\S]*?if \(current !== null\) trackAdvancement\(current\)/)
})

test('the playback clock ignores stale responses with older persistedCapturedAt', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000

  // First capture and sync with persisted capture at 100000
  const cap1 = clock.capture(localNow)
  assert.equal(cap1, localNow)  // 100000
  clock.sync(100_000, localNow, 100_000, cap1)
  // offset = 0, lastCapturedAt = 100001, lastAcceptedAt = 100000, lastPersistedCapturedAt = 100000
  assert.equal(clock.capture(localNow), 100_001)

  // Second capture and sync with newer persisted capture at 110000
  const cap2 = clock.capture(localNow + 1_000)
  assert.equal(cap2, 101_000)  // 101000
  clock.sync(101_000, localNow + 1_000, 110_000, cap2)
  // offset = 0, lastCapturedAt = lastAcceptedAt = lastPersistedCapturedAt = 110000
  // The next capture must clear the persisted floor, not merely the local clock.
  assert.equal(clock.capture(localNow + 2_000), 110_001)

  // Stale response arrives with older persisted capture (100000)
  // Must not lower the floor or offset
  const cap3 = clock.capture(localNow + 500)
  clock.sync(100_500, localNow + 500, 100_000, cap3)
  // Next capture should continue above the newer persisted floor (offset unchanged)
  const nextCapture = clock.capture(localNow + 3_000)
  assert.equal(nextCapture, 110_003, 'stale response must not lower the capture floor or offset')

  // Stale response with newer serverNow but older persistedCapturedAt (105000 < 110000)
  const cap4 = clock.capture(localNow + 4_000)
  clock.sync(102_000, localNow + 4_000, 105_000, cap4)
  const afterStale = clock.capture(localNow + 5_000)
  assert.equal(afterStale, 110_005, 'stale response must not lower the capture floor or offset')

  // Fresh response with newer persistedCapturedAt (115000 > 110000) is processed
  const cap5 = clock.capture(localNow + 6_000)
  clock.sync(103_000, localNow + 6_000, 115_000, cap5)
  // offset = 103000 - 106000 = -3000
  // lastPersistedCapturedAt = lastCapturedAt = lastAcceptedAt = 115000
  const afterFresh = clock.capture(localNow + 7_000)  // nextCaptureTimestamp(115000, 107000 - 3000) = nextCaptureTimestamp(115000, 104000) = 115001
  assert.equal(afterFresh, 115_001, 'fresh response updates offset and floor')
})

// --- Fix 1 tests: youtube-player startup zero gate ---

test('youtube-player: 5s PLAYING timeout does not make startup 0 eligible when resume point is nonzero', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // The armResumeSettle timeout re-reads getCurrentTime via tryGetCurrentTime and
  // checks playbackHasAdvanced or atGenuineZero against that fresh sample. The
  // zero check floors through the shared helper, so 0.5 is also a startup zero.
  assert.match(player, /playingAdvanceTimer = setTimeout\(\(\) => \{[\s\S]*?const currentAtTimeout = tryGetCurrentTime\(\)[\s\S]*?if \(currentAtTimeout === null\) return[\s\S]*?const atGenuineZero = currentAtTimeout !== null[\s\S]*?persistedPositionSeconds\(currentAtTimeout\) === 0[\s\S]*?resumeSeconds\(startRef\.current, instance\?\.getDuration\(\) \?\? 0\) === 0[\s\S]*?if \(playbackHasAdvanced \|\| atGenuineZero\) \{[\s\S]*?settleResume\(\)/)
  // The save function rejects startup zeros
  assert.match(player, /const isGenuineZeroSeek = seconds === 0 && resumePoint === 0/)
  assert.match(player, /if \(seconds === 0 && !playbackHasAdvanced && !isGenuineZeroSeek\) \{[\s\S]*?return/)
  // trackAdvancement sets playbackHasAdvanced when currentTime increases
  assert.match(player, /playbackHasAdvanced = true/)
})

test('youtube-player: a landed resume permits a later zero, a startup zero stays blocked', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // settleResume (resumeReached, bounded recovery or timeout) marks the seek as landed.
  assert.match(player, /const settleResume = \(\) => \{[\s\S]*?playbackHasAdvanced = true[\s\S]*?seekPending = false[\s\S]*?positionSettled = true/)
  // The already-at-resume-point path marks eligibility without needing a seek.
  assert.match(player, /if \(needsSeek\) \{[\s\S]*?seekPending = true[\s\S]*?\} else \{[\s\S]*?seekPending = false[\s\S]*?playbackHasAdvanced = true[\s\S]*?positionSettled = true/)
  // Advancing playback still opens the gate during failed-seek recovery.
  assert.match(player, /if \(advancingTicks >= ADVANCING_TICKS_REQUIRED\) \{[\s\S]*?playbackHasAdvanced = true/)
  // Until any of those happened, a startup 0 cannot overwrite a nonzero resume point.
  assert.match(player, /const isGenuineZeroSeek = seconds === 0 && resumePoint === 0/)
  assert.match(player, /if \(seconds === 0 && !playbackHasAdvanced && !isGenuineZeroSeek\) \{[\s\S]*?return/)
})

test('youtube-player: a stored 1s resume point and subsecond startup readings still seek and must not open the zero-save gate', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  const domain = source('progress/domain.ts')

  // The shared boundary lives in the domain: floor, normalize, then compare
  // whole seconds to whole seconds (0.5 never counts as a landed 1s resume).
  assert.match(domain, /export function persistedPositionSeconds\(reading: number\): number \| null \{\s*return normalizePositionSeconds\(Math\.floor\(reading\)\)/)
  assert.match(domain, /persisted >= 1 && Math\.abs\(persisted - target\) <= 1/)
  assert.match(player, /import \{ persistedPositionSeconds, resumePositionReached, resumeSeconds \} from '\.\.\/\.\.\/\.\.\/progress\/domain'/)

  // resumeReached() floors the reading and delegates the settled decision to
  // the shared predicate; raw float comparisons are gone.
  assert.match(player, /const resumeReached = \(\) => \{[\s\S]*?const current = tryGetCurrentTime\(\)[\s\S]*?if \(current === null\) return false[\s\S]*?const start = resumeSeconds\(startRef\.current, instance\.getDuration\(\)\)[\s\S]*?return resumePositionReached\(persistedPositionSeconds\(current\), start\)/)
  assert.doesNotMatch(player, /Math\.abs\(current - start\) <= 1/)
  assert.doesNotMatch(player, /current <= 0 && start > 0/)

  // onReady with start=1, current=0 / 0.5 / 0.99 floors to 0 and takes the seek
  // path (seekTo(start, true)), not the already-at-resume branch.
  assert.match(player, /const persisted = current === null \? null : persistedPositionSeconds\(current\)/)
  assert.match(player, /const needsSeek = !resumePositionReached\(persisted, start\)/)
  assert.match(player, /if \(needsSeek\) instance\?\.seekTo\(start, true\)/)
  assert.doesNotMatch(player, /start > 0 \? current <= 0 \|\| current < start - 1 : current > 1/)
  assert.match(player, /if \(needsSeek\) \{[\s\S]*?seekPending = true[\s\S]*?positionSettled = false[\s\S]*?armResumeSettle\(\)[\s\S]*?\} else \{[\s\S]*?seekPending = false[\s\S]*?playbackHasAdvanced = true[\s\S]*?positionSettled = true/)

  // save() writes that same whole-second value and still refuses a startup 0
  // while the zero-save gate is closed; only a genuine zero target is exempt.
  assert.match(player, /const seconds = persistedPositionSeconds\(currentTime\)/)
  assert.match(player, /const isGenuineZeroSeek = seconds === 0 && resumePoint === 0/)
  assert.match(player, /if \(seconds === 0 && !playbackHasAdvanced && !isGenuineZeroSeek\) \{[\s\S]*?return/)

  // Unavailable time still cannot settle or open the zero-save gate.
  assert.match(player, /if \(current === null\) return false/)
  assert.match(player, /if \(current === null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true[\s\S]*?lastSeenTime = null[\s\S]*?advancingTicks = 0[\s\S]*?\}[\s\S]*?return[\s\S]*?\}/)
})

test('youtube-player: unavailable getCurrentTime cannot open the zero-save gate', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // The unavailable-time branch must never settle or mark playback advanced,
  // even when the player reports PLAYING/PAUSED. It only primes bounded
  // recovery so the interval can settle once time becomes readable.
  const unavailableBranch = player.match(/if \(current === null\) \{[\s\S]*?\n        \}\n        if \(playingOrPaused && current !== null\) \{/)?.[0] ?? ''
  assert.ok(unavailableBranch, 'the unavailable-time branch is present')
  assert.doesNotMatch(unavailableBranch, /settleResume\(\)/)
  assert.doesNotMatch(unavailableBranch, /playbackHasAdvanced = true/)
  assert.match(unavailableBranch, /playbackAdvancing = true/)
  assert.match(unavailableBranch, /lastSeenTime = null/)
  assert.doesNotMatch(player, /current === null && playingOrPaused/)

  // A startup 0 read after the unavailable sample stays blocked for a nonzero
  // resume point; the only exempt zero is a genuine seek to a zero resume point.
  assert.match(player, /const isGenuineZeroSeek = seconds === 0 && resumePoint === 0/)
  assert.match(player, /if \(seconds === 0 && !playbackHasAdvanced && !isGenuineZeroSeek\) \{[\s\S]*?return/)

  // Settlement still happens when the seek lands or playback demonstrably
  // advances through ADVANCING_TICKS_REQUIRED increasing readings. The 5s
  // fallback also refuses to settle on another unavailable sample.
  assert.match(player, /if \(resumeReached\(\)\) \{[\s\S]*?settleResume\(\)[\s\S]*?return[\s\S]*?\}/)
  assert.match(player, /if \(advancingTicks >= ADVANCING_TICKS_REQUIRED\) \{[\s\S]*?playbackHasAdvanced = true[\s\S]*?clearPlayingAdvanceTimer\(\)[\s\S]*?settleResume\(\)/)
  assert.match(player, /const currentAtTimeout = tryGetCurrentTime\(\)[\s\S]*?if \(currentAtTimeout === null\) return/)
})

// --- Fix 3 tests: shared whole-second startup boundary ---

test('resume decisions use persisted whole seconds across subsecond readings', () => {
  const readings = [0, 0.4, 0.5, 0.99, 1, 1.2]
  // Columns: persisted / reached / needsSeek / startupZeroBlocked / startupFlush.
  // A null flush means positionSettled is still false, so nothing may be saved.
  const rows = [
    {target: 0, persisted: [0, 0, 0, 0, 1, 1], reached: [true, true, true, true, true, true],
      needsSeek: [false, false, false, false, false, false], blocked: [false, false, false, false, false, false],
      flush: [0, 0, 0, 0, 1, 1]},
    {target: 1, persisted: [0, 0, 0, 0, 1, 1], reached: [false, false, false, false, true, true],
      needsSeek: [true, true, true, true, false, false], blocked: [true, true, true, true, false, false],
      flush: [null, null, null, null, 1, 1]},
    {target: 2, persisted: [0, 0, 0, 0, 1, 1], reached: [false, false, false, false, true, true],
      needsSeek: [true, true, true, true, false, false], blocked: [true, true, true, true, false, false],
      flush: [null, null, null, null, 1, 1]},
    {target: 100, persisted: [0, 0, 0, 0, 1, 1], reached: [false, false, false, false, false, false],
      needsSeek: [true, true, true, true, true, true], blocked: [true, true, true, true, false, false],
      flush: [null, null, null, null, null, null]},
  ]
  for (const row of rows) {
    readings.forEach((reading, index) => {
      const label = `target=${row.target}, reading=${reading}`
      const persisted = persistedPositionSeconds(reading)
      const reached = resumePositionReached(persisted, row.target)
      // Each reading is available, so onReady's needsSeek is exactly !reached.
      const needsSeek = !reached
      const playbackHasAdvanced = false
      const isGenuineZeroSeek = persisted === 0 && row.target === 0
      const blocked = persisted === 0 && !playbackHasAdvanced && !isGenuineZeroSeek
      const flush = reached ? persisted : null

      assert.equal(persisted, row.persisted[index], `${label}: persisted whole seconds`)
      assert.equal(reached, row.reached[index], `${label}: resume reached`)
      assert.equal(needsSeek, row.needsSeek[index], `${label}: onReady needs seek`)
      assert.equal(blocked, row.blocked[index], `${label}: startup zero flush blocked`)
      assert.equal(flush, row.flush[index], `${label}: value a startup flush may save`)
    })
  }
  // Unavailable readings can neither settle nor skip the seek.
  assert.equal(resumePositionReached(null, 0), false)
  assert.equal(resumePositionReached(null, 1), false)
  assert.equal(resumePositionReached(null, 100), false)
  assert.equal(persistedPositionSeconds(Number.NaN), null)
  assert.equal(persistedPositionSeconds(Infinity), null)
})

test('a deliberate seek to zero after settle may save 0 for any former target', () => {
  for (const target of [1, 2, 100]) {
    for (const reading of [0, 0.5]) {
      const persisted = persistedPositionSeconds(reading)
      assert.equal(persisted, 0)
      assert.equal(resumePositionReached(persisted, target), false, 'a startup zero is not a landed resume')
      // Once settleResume opened the gate (landed seek, advancement, or a
      // genuine zero resume), a later deliberate seek to zero may save 0.
      const playbackHasAdvanced = true
      const isGenuineZeroSeek = persisted === 0 && target === 0
      const blocked = persisted === 0 && !playbackHasAdvanced && !isGenuineZeroSeek
      assert.equal(blocked, false, `target=${target}, reading=${reading}: deliberate zero must be saved`)
    }
  }
})

// --- Fix 2 tests: playback clock sync with requestCapturedAt ---

test('playback clock: newer local capture in flight, older response arrives does not rebase newer capture', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  const serverNow = 100_000

  // First capture and sync (calibration)
  const cap1 = clock.capture(localNow)
  clock.sync(serverNow, localNow, serverNow, cap1)
  assert.equal(clock.capture(localNow), serverNow + 1)

  // Second capture sent (newer, in-flight)
  const cap2 = clock.capture(localNow + 1_000)  // 100001 + 1 = 100002

  // An OLDER request's accepted response arrives late (from cap1, after cap2 was sent).
  clock.sync(serverNow + 100, localNow + 200, serverNow, cap1)

  // Capturing again at the original local time must extend cap2 strictly, not
  // the older cap1 floor (which would land at or below the in-flight capture).
  assert.equal(clock.capture(localNow), cap2 + 1,
    'late accepted response for older request must not lower the newer in-flight floor')
  assert.ok(clock.capture(localNow + 1_000) > cap2,
    'a capture at the in-flight local time stays above the in-flight capture')

  // A late REJECTED response for an older, too-far-ahead capture must not rebase
  // a still newer capture that is already in flight either.
  const rejectedClock = createPlaybackCaptureClock()
  const first = rejectedClock.capture(localNow)
  rejectedClock.sync(serverNow, localNow, serverNow, first)
  const tooFarAhead = rejectedClock.capture(localNow + 60_000)  // server rejects it
  assert.ok(tooFarAhead > serverNow + CAPTURE_CLOCK_SKEW_MS)
  const inFlight = rejectedClock.capture(localNow + 60_001)
  rejectedClock.sync(serverNow, localNow + 60_000, serverNow, tooFarAhead)
  assert.equal(rejectedClock.capture(localNow + 60_001), inFlight + 1,
    'late rejected response for older request must not lower the newer in-flight floor')
})

test('playback clock: a late first response cannot rebase below a newer in-flight capture', () => {
  const clock = createPlaybackCaptureClock()
  const first = clock.capture(100_000)
  const newerInFlight = clock.capture(135_000)
  assert.equal(first, 100_000)
  assert.equal(newerInFlight, 135_000)

  // The 135000 save already persisted, but the first request's response arrives late.
  clock.sync(100_000, 100_000, 135_000, first)

  const nextCapture = clock.capture(100_000)
  assert.equal(nextCapture, 135_001)
  assert.ok(nextCapture > newerInFlight,
    'a late response for the 100000 capture must not lower the floor under the 135000 capture')
})

test('playback clock: persistedCapturedAt newer than rebase floor raises floor before rebase', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  const serverNow = 100_000

  // First capture and sync with persisted at 100000
  const cap1 = clock.capture(localNow)
  clock.sync(serverNow, localNow, serverNow, cap1)
  // lastPersistedCapturedAt = 100000, lastAcceptedAt = 100000

  assert.equal(clock.capture(localNow), serverNow + 1)

  // Second capture
  const cap2 = clock.capture(localNow + 1_000)

  // Response arrives with a NEWER persistedCapturedAt (110000) than the would-be rebase floor
  // The sync must incorporate persistedCapturedAt FIRST, then update offset.
  // This ensures the persisted floor is raised before any rebase logic runs.
  clock.sync(serverNow + 5_000, localNow + 1_000, serverNow + 10_000, cap2)

  // The persisted floor should be raised to 110000
  // (We can't directly observe internal state, but we can verify captures stay monotonic
  // and a later rejected capture would recover to this floor.)
  // Simulate a far-ahead capture that gets rejected - recovery should use the 110000 floor.
  const jumpedLocalNow = localNow + 60_000
  const cap3 = clock.capture(jumpedLocalNow)  // This will be far ahead
  // Server responds with serverNow=105000 and persisted=110000
  clock.sync(serverNow + 5_000, jumpedLocalNow, serverNow + 10_000, cap3)

  // Recovery should land on the persisted floor (110000), not a lower value
  const recoveredCapture = clock.capture(jumpedLocalNow)
  assert.ok(recoveredCapture >= 110_000, 'recovery must use the raised persisted floor')
})

test('playback clock: rejected too-far-ahead capture does not pin floor to rejected timestamp', () => {
  const clock = createPlaybackCaptureClock()
  const localNow = 100_000
  const serverNow = 100_000
  const serverNowIso = new Date(serverNow).toISOString()

  // Calibration
  const cap1 = clock.capture(localNow)
  clock.sync(serverNow, localNow, serverNowIso, cap1)
  assert.equal(clock.capture(localNow), serverNow + 1)

  // Simulate a local clock jump: capture is far ahead (60s) and will be rejected
  const jumpedLocalNow = localNow + 60_000
  const cap2 = clock.capture(jumpedLocalNow)  // This is ~60s ahead, > CAPTURE_CLOCK_SKEW_MS (30s)

  // Server responds with serverNow (100000) and persistedCapturedAt = 100000
  // The capture cap2 is rejected as too far ahead.
  clock.sync(serverNow, jumpedLocalNow, serverNowIso, cap2)

  // Recovery must NOT pin the floor to the rejected cap2 value.
  // Next capture should be based on lastAcceptedAt (serverNow), not cap2.
  const nextCapture = clock.capture(jumpedLocalNow)
  assert.equal(nextCapture, serverNow + 1, 'rejected capture must not pin the floor')

  // Subsequent captures continue correctly
  const laterCapture = clock.capture(jumpedLocalNow + 1_000)
  assert.equal(laterCapture, serverNow + 1_000)
})

test('playback clock: recovery does not drop below last persisted/accepted capture (125000/165000/125001 regression)', () => {
  const clock = createPlaybackCaptureClock()
  const cap125kIso = new Date(125_000).toISOString()
  const cap125k1Iso = new Date(125_001).toISOString()

  // A capture 25s ahead of the server is still inside the allowed skew and is accepted.
  const cap1 = clock.capture(125_000)
  assert.equal(cap1, 125_000)
  clock.sync(100_000, 125_000, cap125kIso, cap1)
  // lastPersistedCapturedAt = 125000, lastAcceptedAt = 125000

  // After a local clock jump the next capture is 65s ahead of the server and is rejected.
  const cap2 = clock.capture(190_000)
  assert.equal(cap2, 165_000)
  assert.ok(165_000 > 100_000 + CAPTURE_CLOCK_SKEW_MS)

  // The rejected response carries an advanced (but still lagging) server clock.
  // Recovery must not rebase to 101000 or the next save would be stuck below 125000.
  clock.sync(101_000, 190_000, cap125kIso, cap2)
  assert.equal(clock.capture(190_000), 125_001)
  assert.equal(clock.capture(190_001), 125_002)

  // A later accepted capture raises the floor, while a later sync keeps captures ordered.
  const cap3 = clock.capture(200_000)
  clock.sync(110_000, 200_000, cap125k1Iso, cap3)
  assert.ok(clock.capture(200_000) > 125_002)
})
