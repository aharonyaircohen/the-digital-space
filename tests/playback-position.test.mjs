import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  ADVANCING_TICKS_REQUIRED, AUTO_MARK_WATCHED_RATIO, autoMarkWatchedEnabled,
  isGenuineZeroResume, mayOpenSaveGateFromAdvancement, maySavePersistedPosition,
  maySettleFromPlayingTimeout, normalizeDurationSeconds, normalizePositionSeconds, persistedPositionSeconds,
  primeAdvancement, recordAdvancementReading, resumePositionReached, resumeSeconds,
} from '../progress/domain.ts'
import {
  AUTO_NEXT_SECONDS, autoNextPlan, autoNextReady, autoNextRemaining, CAPTURE_CLOCK_SKEW_MS,
  createLatestOnlyGate, createPlaybackCaptureClock, nextCaptureTimestamp, normalizeCapturedAt, playbackSaveDue, PLAYBACK_SAVE_INTERVAL_MS,
  rememberPlaybackPosition, waitForKnownDuration,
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

test('durations are whole seconds after flooring, bounded to a day', () => {
  // The IFrame API may hand back a fractional reading, which used to be dropped.
  assert.equal(normalizeDurationSeconds(760.5), 760)
  assert.equal(normalizeDurationSeconds(1.9), 1)
  assert.equal(normalizeDurationSeconds(0.9), null)
  // Readings that were already whole seconds are unchanged.
  assert.equal(normalizeDurationSeconds(1), 1)
  assert.equal(normalizeDurationSeconds(760), 760)
  assert.equal(normalizeDurationSeconds(86_400), 86_400)
  // Floored first, then the existing upper bound still applies.
  assert.equal(normalizeDurationSeconds(86_400.5), 86_400)
  assert.equal(normalizeDurationSeconds(86_401), null)
  assert.equal(normalizeDurationSeconds(86_401.5), null)
  // Still rejected: non-numbers, NaN, Infinity, zero and negatives.
  assert.equal(normalizeDurationSeconds(0), null)
  assert.equal(normalizeDurationSeconds(-1), null)
  assert.equal(normalizeDurationSeconds(-0.5), null)
  assert.equal(normalizeDurationSeconds(NaN), null)
  assert.equal(normalizeDurationSeconds(Infinity), null)
  assert.equal(normalizeDurationSeconds(-Infinity), null)
  for (const value of ['760', '', null, undefined, {}]) {
    assert.equal(normalizeDurationSeconds(value), null)
  }
})

test('resume resets near the end and ignores missing positions', () => {
  assert.equal(resumeSeconds(undefined, 600), 0)
  assert.equal(resumeSeconds(0, 600), 0)
  assert.equal(resumeSeconds(-1, 600), 0)
  assert.equal(resumeSeconds('x', 600), 0)
  assert.equal(resumeSeconds(null, 600), 0)
  assert.equal(resumeSeconds(120, 600), 120)
  assert.equal(resumeSeconds(120), 120)
  assert.equal(resumeSeconds(596, 600), 0)
  assert.equal(resumeSeconds(597, 600), 0)
  assert.equal(resumeSeconds(600, 600), 0)
  assert.equal(resumeSeconds(610, 600), 0)
  assert.equal(resumeSeconds(5000, 100), 0)
  // A fractional duration is floored before the tail check: a 600.9s video
  // behaves like a 600s one, so 595s is already inside the final five seconds.
  assert.equal(resumeSeconds(595, 600.9), 0)
  assert.equal(resumeSeconds(594, 600.9), 594)
  // An unknown duration cannot expose the tail, so the saved position is kept.
  assert.equal(resumeSeconds(120, 0), 120)
  assert.equal(resumeSeconds(120, NaN), 120)
  assert.equal(resumeSeconds(300, 0), 300)
  assert.equal(resumeSeconds(300, NaN), 300)
  assert.equal(resumeSeconds(300, Infinity), 300)
  assert.equal(resumeSeconds(300, -10), 300)
  assert.equal(resumeSeconds(300, null), 300)
  assert.equal(resumeSeconds(300, undefined), 300)
  // A numeric string is not a known duration: it stays unknown.
  assert.equal(resumeSeconds(597, '600'), 597)
})

test('waitForKnownDuration returns immediately when the duration is known', async () => {
  let reads = 0
  let sleeps = 0
  const duration = await waitForKnownDuration(
    () => { reads++; return 600 },
    async () => { sleeps++ },
  )
  assert.equal(duration, 600)
  assert.equal(reads, 1, 'a known duration needs a single read')
  assert.equal(sleeps, 0, 'a known duration must not sleep')
})

test('waitForKnownDuration waits until the duration becomes known', async () => {
  const readings = [0, NaN, 600.9]
  let reads = 0
  let sleeps = 0
  const duration = await waitForKnownDuration(
    () => readings[reads++],
    async () => { sleeps++ },
  )
  assert.equal(duration, 600, 'a fractional duration is floored')
  assert.equal(reads, 3)
  assert.equal(sleeps, 2, 'the wait sleeps between the reads')
})

test('waitForKnownDuration gives up after the attempts', async () => {
  for (const read of [() => 0, () => NaN, () => { throw new Error('player gone') }]) {
    let reads = 0
    let sleeps = 0
    const duration = await waitForKnownDuration(
      () => { reads++; return read() },
      async () => { sleeps++ },
      {attempts: 4},
    )
    assert.equal(duration, null)
    assert.equal(reads, 4, 'the attempts bound the reads exactly')
    assert.equal(sleeps, 3, 'the wait sleeps between the reads')
  }
  // A string is not a known duration either.
  let reads = 0
  const ignored = await waitForKnownDuration(() => { reads++; return '600' }, async () => {}, {attempts: 2})
  assert.equal(ignored, null)
  assert.equal(reads, 2)
})

test('waitForKnownDuration respects shouldContinue callback', async () => {
  let reads = 0
  let sleeps = 0
  let continueFlag = true
  const duration = await waitForKnownDuration(
    () => { reads++; return 600 },
    async () => { sleeps++ },
    {shouldContinue: () => continueFlag},
  )
  assert.equal(duration, 600, 'returns known duration immediately')
  assert.equal(reads, 1)
  assert.equal(sleeps, 0)
})

test('waitForKnownDuration aborts when shouldContinue turns false before next attempt', async () => {
  // shouldContinue checked at start of each attempt. Turn it off after first sleep.
  const readings = [0, NaN, 600]
  let reads = 0
  let sleeps = 0
  let continueFlag = true
  const duration = await waitForKnownDuration(
    () => readings[reads++],
    async () => { sleeps++; if (sleeps === 1) continueFlag = false },
    {attempts: 6, intervalMs: 10, shouldContinue: () => continueFlag},
  )
  // attempt 0: check true, read 0, sleep (sets flag false in callback);
  // attempt 1: check false -> abort with null, no read
  assert.equal(duration, null, 'aborts and returns null when shouldContinue becomes false')
  assert.equal(reads, 1, 'reads once: attempt 0 only')
  assert.equal(sleeps, 1, 'sleeps once: after attempt 0')
})

// --- createLatestOnlyGate behavioural tests ---

test('createLatestOnlyGate: next() returns incrementing tokens', () => {
  const gate = createLatestOnlyGate()
  assert.equal(gate.next(), 1)
  assert.equal(gate.next(), 2)
  assert.equal(gate.next(), 3)
})

test('createLatestOnlyGate: isCurrent accepts latest token, rejects stale', () => {
  const gate = createLatestOnlyGate()
  const t1 = gate.next()
  const t2 = gate.next()
  assert.equal(gate.isCurrent(t2), true)
  assert.equal(gate.isCurrent(t1), false)
})

test('createLatestOnlyGate: invalidate rejects all pending tokens', () => {
  const gate = createLatestOnlyGate()
  const t1 = gate.next()
  const t2 = gate.next()
  gate.invalidate()
  const t3 = gate.next()
  assert.equal(gate.isCurrent(t1), false)
  assert.equal(gate.isCurrent(t2), false)
  assert.equal(gate.isCurrent(t3), true)
})

test('createLatestOnlyGate: methods work when destructured (closure reference)', () => {
  const gate = createLatestOnlyGate()
  const { next, isCurrent, invalidate } = gate
  const t1 = next()
  const t2 = next()
  assert.equal(isCurrent(t2), true)
  assert.equal(isCurrent(t1), false)
  invalidate()
  const t3 = next()
  assert.equal(isCurrent(t3), true)
  assert.equal(isCurrent(t2), false)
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
  assert.match(player, /resumeSeconds\(startRef\.current, tryGetDuration\(\)\)/)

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
  assert.match(video, /onPosition=\{\(lessonId, seconds, capturedAt\) => \{\s*setSavedPositions\(current => rememberPlaybackPosition\(current, lessonId, seconds\)\)/)
  assert.match(video, /startSeconds=\{savedPositions\[selected\.id\] \?\? 0\}/)
  assert.match(player, /onPositionRef\.current\(lessonId, seconds, capturedAt\)/)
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
  assert.match(video, /const nextLessonButton = useRef<HTMLAnchorElement>\(null\)/)
  assert.match(video, /nextRef=\{nextLessonButton\}/)
  assert.match(video, /\(nextLessonButton\.current \?\? playerHeading\.current\)\?\.focus\(\)/)
  assert.match(video, /color: 'var\(--ink\)'/)
  assert.match(video, /var\(--tds-focus-ring, var\(--learner-focus-fallback\)\)/)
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
  assert.match(player, /if \(current === null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true[\s\S]*?advancementTracker = primeAdvancement\(null\)[\s\S]*?\}[\s\S]*?return[\s\S]*?\}/)
  assert.doesNotMatch(player, /current === null && playingOrPaused/)
  // With concrete time, bounded recovery still applies while playing/paused,
  // but the prime floors through the shared helper.
  assert.match(player, /if \(playingOrPaused && current !== null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true[\s\S]*?advancementTracker = primeAdvancement\(current\)/)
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

test('the player opens saves after bounded recovery on whole-second advancement only', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  const domain = source('progress/domain.ts')
  // armResumeSettle primes the shared tracker when seekPending and
  // playingOrPaused with concrete time (or with null for unavailable time).
  assert.match(player, /if \(playingOrPaused && current !== null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true[\s\S]*?advancementTracker = primeAdvancement\(current\)/)
  // trackAdvancement delegates every tick to the shared helper; raw
  // `current > lastSeenTime` comparisons are gone.
  assert.match(player, /const trackAdvancement = \(current: number\) => \{[\s\S]*?recordAdvancementReading\(advancementTracker, current\)[\s\S]*?if \(mayOpenSaveGateFromAdvancement\(next\)\) \{[\s\S]*?playbackHasAdvanced = true[\s\S]*?clearPlayingAdvanceTimer\(\)[\s\S]*?settleResume\(\)/)
  assert.doesNotMatch(player, /lastSeenTime/)
  assert.doesNotMatch(player, /advancingTicks/)
  assert.doesNotMatch(player, /current > lastSeenTime/)
  assert.doesNotMatch(player, /if \(next\.advanced\)/)
  // The shared fallback requires a persisted whole second and two increasing
  // ticks, for any target including a zero resume point (nothing stored to lose).
  assert.match(domain, /if \(persisted === null \|\| persisted < 1\) return \{tracker, advanced: false, persisted\}/)
  assert.match(domain, /return result\.advanced && result\.persisted !== null && result\.persisted >= 1/)
  assert.doesNotMatch(domain, /return target > 0 && result\.advanced/)
  assert.equal(ADVANCING_TICKS_REQUIRED, 2)
  assert.match(domain, /export const ADVANCING_TICKS_REQUIRED = 2/)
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

test('youtube-player: applyResume preserves playingOrPaused observed during duration wait', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // applyResume must not reset playingOrPaused to false if PLAYING/PAUSED
  // was already observed while waiting for a known duration. It only
  // initialises the flag when no state was seen, matching main's synchronous path.
  // The flag is now simply preserved (no assignment) when a seek is needed.
  assert.match(player, /if \(needsSeek\) \{[\s\S]*?seekPending = true[\s\S]*?positionSettled = false[\s\S]*?\/\/ Preserve playingOrPaused if PLAYING\/PAUSED was already observed[\s\S]*?armResumeSettle\(\)/)
  assert.doesNotMatch(player, /if \(!playingOrPaused\) playingOrPaused = false/)
})

test('youtube-player: second onReady uses token gate instead of durationWaitResolve guard', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // A second onReady gets a fresh token via resumeWaitGate.next(); only the
  // latest operation's result may call applyResume. The old durationWaitResolve
  // guard is removed in favour of the token check in the async continuation.
  assert.match(player, /A second onReady gets a fresh token/)
  assert.match(player, /const token = resumeWaitGate\.next\(\)/)
  assert.match(player, /resumeWaitGate\.isCurrent\(token\)/)
  assert.doesNotMatch(player, /if \(durationWaitResolve\) return/)
})

test('youtube-player: second onReady with settled position applies directly without wait', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // If positionSettled is already true (first onReady settled), a second
  // onReady with unknown duration must not start a new wait; it calls
  // applyResume directly, exactly as main's synchronous path would.
  assert.match(player, /If positionSettled is already true[\s\S]*?if \(positionSettled\) \{[\s\S]*?applyResume\(firstDuration\)[\s\S]*?return[\s\S]*?\}/)
})

test('youtube-player: onReady bumps token and async continuation checks isCurrent', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // onReady calls resumeWaitGate.next() to get a fresh token before any decision.
  assert.match(player, /const token = resumeWaitGate\.next\(\)/)
  // The async .then()/.catch() only calls applyResume if the token is still current.
  assert.match(player, /\.then\(duration => \{ if \(resumeWaitGate\.isCurrent\(token\) && !disposed && !failed\) applyResume\(duration\) \}\)/)
  assert.match(player, /\.catch\(\(\) => \{ if \(resumeWaitGate\.isCurrent\(token\) && !disposed && !failed\) applyResume\(null\) \}\)/)
})

test('youtube-player: cleanup and failure invalidate the resume wait gate', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // clearDurationWaitTimer calls resumeWaitGate.invalidate()
  assert.match(player, /const clearDurationWaitTimer = \(\) => \{[\s\S]*?resumeWaitGate\.invalidate\(\)/)
  // showFallback calls clearDurationWaitTimer (which invalidates the gate)
  assert.match(player, /const showFallback = \(\) => \{[\s\S]*?clearDurationWaitTimer\(\)/)
  // Cleanup calls clearDurationWaitTimer (which invalidates the gate)
  assert.match(player, /return \(\) => \{[\s\S]*?clearDurationWaitTimer\(\)/)
})

test('youtube-player: supersedeDurationWait clears timer and resolver without invalidating gate', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // supersedeDurationWait clears the timer and resolves the promise
  assert.match(player, /const supersedeDurationWait = \(\) => \{[\s\S]*?if \(durationWaitTimer\) \{ clearTimeout\(durationWaitTimer\)/)
  assert.match(player, /if \(durationWaitResolve\) \{[\s\S]*?const resolve = durationWaitResolve[\s\S]*?durationWaitResolve = undefined[\s\S]*?resolve\(\)/)
  // supersedeDurationWait does NOT call resumeWaitGate.invalidate() - its body ends before clearDurationWaitTimer
  assert.match(player, /const supersedeDurationWait = \(\) => \{[\s\S]*?\/\/ Does not invalidate the gate[\s\S]*?\n    \}/)
  // clearDurationWaitTimer calls supersedeDurationWait then invalidates the gate
  assert.match(player, /const clearDurationWaitTimer = \(\) => \{[\s\S]*?supersedeDurationWait\(\)[\s\S]*?resumeWaitGate\.invalidate\(\)/)
})

test('youtube-player: onReady supersedes previous wait and uses waitId with shouldContinue', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // onReady calls supersedeDurationWait before starting a new wait
  assert.match(player, /Supersede any previous duration wait[\s\S]*?supersedeDurationWait\(\)/)
  // Increments currentWaitId to get a fresh waitId
  assert.match(player, /const waitId = \+\+currentWaitId/)
  // Passes shouldContinue that checks waitId and gate token
  assert.match(player, /shouldContinue: \(\) => !disposed && !failed && currentWaitId === waitId && resumeWaitGate\.isCurrent\(token\)/)
})

// --- Fix 1 tests: youtube-player startup zero gate ---

test('youtube-player: 5s PLAYING timeout does not make startup 0 eligible when resume point is nonzero', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  const domain = source('progress/domain.ts')
  // The armResumeSettle timeout re-reads getCurrentTime via tryGetCurrentTime,
  // floors that fresh sample and delegates the settle decision to the shared
  // helper, so 0.5 is also a startup zero for a nonzero target.
  assert.match(player, /playingAdvanceTimer = setTimeout\(\(\) => \{[\s\S]*?const currentAtTimeout = tryGetCurrentTime\(\)[\s\S]*?if \(currentAtTimeout === null\) return[\s\S]*?const persistedAtTimeout = persistedPositionSeconds\(currentAtTimeout\)[\s\S]*?const resumePointAtTimeout = resumeSeconds\(startRef\.current, tryGetDuration\(\)\)[\s\S]*?if \(maySettleFromPlayingTimeout\(persistedAtTimeout, resumePointAtTimeout, playbackHasAdvanced\)\) \{[\s\S]*?settleResume\(\)/)
  assert.match(domain, /return playbackHasAdvanced \|\| isGenuineZeroResume\(persisted, target\)/)
  assert.equal(maySettleFromPlayingTimeout(0, 1, false), false)
  assert.equal(maySettleFromPlayingTimeout(persistedPositionSeconds(0.5), 1, false), false)
  assert.equal(maySettleFromPlayingTimeout(null, 1, false), false)
  assert.equal(maySettleFromPlayingTimeout(0, 0, false), true)
  assert.equal(maySettleFromPlayingTimeout(0, 1, true), true)
  // The save function rejects startup zeros through the shared gate.
  assert.match(player, /const resumePoint = resumeSeconds\(startRef\.current, tryGetDuration\(\)\)/)
  assert.match(player, /if \(!maySavePersistedPosition\(seconds, resumePoint, playbackHasAdvanced\)\) \{[\s\S]*?return/)
  assert.equal(isGenuineZeroResume(0, 0), true)
  assert.equal(isGenuineZeroResume(0, 1), false)
  // trackAdvancement sets playbackHasAdvanced when the helper reports advancement
  assert.match(player, /if \(mayOpenSaveGateFromAdvancement\(next\)\) \{[\s\S]*?playbackHasAdvanced = true/)
})

test('youtube-player: a landed resume permits a later zero, a startup zero stays blocked', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  // settleResume (resumeReached, bounded recovery or timeout) marks the seek as landed.
  assert.match(player, /const settleResume = \(\) => \{[\s\S]*?playbackHasAdvanced = true[\s\S]*?seekPending = false[\s\S]*?positionSettled = true/)
  // The already-at-resume-point path marks eligibility without needing a seek.
  assert.match(player, /if \(needsSeek\) \{[\s\S]*?seekPending = true[\s\S]*?\} else \{[\s\S]*?seekPending = false[\s\S]*?playbackHasAdvanced = true[\s\S]*?positionSettled = true/)
  // Whole-second advancing playback still opens the gate during failed-seek recovery.
  assert.match(player, /if \(mayOpenSaveGateFromAdvancement\(next\)\) \{[\s\S]*?playbackHasAdvanced = true/)
  // Until any of those happened, a startup 0 cannot overwrite a nonzero resume point.
  assert.match(player, /const resumePoint = resumeSeconds\(startRef\.current, tryGetDuration\(\)\)/)
  assert.match(player, /if \(!maySavePersistedPosition\(seconds, resumePoint, playbackHasAdvanced\)\) \{[\s\S]*?return/)
  assert.equal(maySavePersistedPosition(0, 1, false), false)
  assert.equal(maySavePersistedPosition(0, 1, true), true)
})

test('youtube-player: a stored 1s resume point and subsecond startup readings still seek and must not open the zero-save gate', () => {
  const player = source('app/(learner)/_components/youtube-player.tsx')
  const domain = source('progress/domain.ts')

  // The shared boundary lives in the domain: floor, normalize, then compare
  // whole seconds to whole seconds (0.5 never counts as a landed 1s resume).
  assert.match(domain, /export function persistedPositionSeconds\(reading: number\): number \| null \{\s*return normalizePositionSeconds\(Math\.floor\(reading\)\)/)
  assert.match(domain, /persisted >= 1 && Math\.abs\(persisted - target\) <= 1/)
  assert.match(player, /from '\.\.\/\.\.\/\.\.\/progress\/domain'/)
  for (const helper of ['persistedPositionSeconds', 'resumePositionReached', 'resumeSeconds', 'primeAdvancement', 'recordAdvancementReading', 'mayOpenSaveGateFromAdvancement', 'maySettleFromPlayingTimeout', 'maySavePersistedPosition']) {
    assert.match(player, new RegExp(`\\b${helper}\\b`), `the player uses ${helper}`)
  }

  // resumeReached() floors the reading and delegates the settled decision to
  // the shared predicate; raw float comparisons are gone.
  assert.match(player, /const resumeReached = \(\) => \{[\s\S]*?const current = tryGetCurrentTime\(\)[\s\S]*?if \(current === null\) return false[\s\S]*?const start = resumeSeconds\(startRef\.current, tryGetDuration\(\)\)[\s\S]*?return resumePositionReached\(persistedPositionSeconds\(current\), start\)/)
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
  assert.match(player, /if \(!maySavePersistedPosition\(seconds, resumePoint, playbackHasAdvanced\)\) \{[\s\S]*?return/)
  assert.equal(maySavePersistedPosition(0, 1, false), false)

  // Unavailable time still cannot settle or open the zero-save gate.
  assert.match(player, /if \(current === null\) return false/)
  assert.match(player, /if \(current === null\) \{[\s\S]*?if \(!playbackAdvancing\) \{[\s\S]*?playbackAdvancing = true[\s\S]*?advancementTracker = primeAdvancement\(null\)[\s\S]*?\}[\s\S]*?return[\s\S]*?\}/)
  assert.equal(primeAdvancement(null).lastPersisted, null)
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
  assert.match(unavailableBranch, /advancementTracker = primeAdvancement\(null\)/)
  assert.doesNotMatch(player, /current === null && playingOrPaused/)

  // A startup 0 read after the unavailable sample stays blocked for a nonzero
  // resume point; the only exempt zero is a genuine seek to a zero resume point.
  assert.match(player, /if \(!maySavePersistedPosition\(seconds, resumePoint, playbackHasAdvanced\)\) \{[\s\S]*?return/)
  assert.equal(maySavePersistedPosition(0, 1, false), false)
  assert.equal(maySavePersistedPosition(0, 0, false), true)

  // Settlement still happens when the seek lands or playback advances through
  // ADVANCING_TICKS_REQUIRED whole-second readings. The 5s fallback also
  // refuses to settle on another unavailable sample.
  assert.match(player, /if \(resumeReached\(\)\) \{[\s\S]*?settleResume\(\)[\s\S]*?return[\s\S]*?\}/)
  assert.match(player, /if \(mayOpenSaveGateFromAdvancement\(next\)\) \{[\s\S]*?playbackHasAdvanced = true[\s\S]*?clearPlayingAdvanceTimer\(\)[\s\S]*?settleResume\(\)/)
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
      // The player's save gate is the shared helper, including page-hide,
      // pause/ENDED and the cleanup flush.
      const maySave = maySavePersistedPosition(persisted, row.target, false)
      const blocked = !maySave
      const flush = reached && maySave ? persisted : null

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
      assert.equal(maySavePersistedPosition(persisted, target, true), true,
        `target=${target}, reading=${reading}: deliberate zero must be saved`)
    }
  }
})

// --- Resume/startup-zero invariant: seeded simulator of the player policy ---

function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

// Mirrors the player's settle + save policy using only the shared domain
// helpers. `saved` is the resume point already stored for the lesson.
function createResumeSimulator(saved, duration) {
  const target = resumeSeconds(saved, duration)
  const sim = {
    target,
    stored: saved,
    settled: false,
    seekPending: false,
    playbackHasAdvanced: false,
    playbackAdvancing: false,
    tracker: primeAdvancement(null),
    lastAdvancement: null,
    settleReason: null,
    saves: [],
    persisted(reading) {
      return reading === null ? null : persistedPositionSeconds(reading)
    },
    settle(reason, persisted) {
      // Every settle must be justified by a valid path.
      if (reason === 'resume-reached' || reason === 'already-at-target') {
        assert.equal(resumePositionReached(persisted, target), true, `${reason} must use the shared reached check`)
      } else if (reason === 'advancement') {
        assert.notEqual(persisted, null)
        assert.ok(persisted >= 1, 'advancement needs a whole-second reading')
        assert.ok(sim.tracker.ticks >= ADVANCING_TICKS_REQUIRED, 'advancement needs the required ticks')
        assert.equal(mayOpenSaveGateFromAdvancement(sim.lastAdvancement), true,
          'advancement settle must use the shared gate helper')
      } else if (reason === 'genuine-zero') {
        assert.equal(isGenuineZeroResume(persisted, target), true)
      } else if (reason === 'already-advanced') {
        assert.equal(sim.playbackHasAdvanced, true, 'the gate must already be open')
      } else {
        assert.fail(`unknown settle reason: ${reason}`)
      }
      sim.playbackHasAdvanced = true
      sim.seekPending = false
      sim.settled = true
      sim.settleReason = reason
    },
    onReady(reading) {
      const persisted = sim.persisted(reading)
      if (resumePositionReached(persisted, target)) {
        sim.settle('already-at-target', persisted)
        return false
      }
      sim.seekPending = true
      sim.settled = false
      sim.playbackHasAdvanced = false
      return true
    },
    // armResumeSettle: onStateChange/resumeReached first, then the unavailable
    // prime or the playingOrPaused prime, then the 5s time-based fallback.
    arm(reading, playingOrPaused) {
      if (!sim.seekPending) return
      const persisted = sim.persisted(reading)
      if (resumePositionReached(persisted, target)) { sim.settle('resume-reached', persisted); return }
      if (reading === null) {
        sim.playbackAdvancing = true
        sim.tracker = primeAdvancement(null)
        return
      }
      if (playingOrPaused) {
        sim.playbackAdvancing = true
        sim.tracker = primeAdvancement(reading)
      }
    },
    interval(reading) {
      const persisted = sim.persisted(reading)
      if (sim.seekPending) {
        if (resumePositionReached(persisted, target)) sim.settle('resume-reached', persisted)
        else if (sim.playbackAdvancing && reading !== null) {
          const next = recordAdvancementReading(sim.tracker, reading)
          sim.tracker = next.tracker
          sim.lastAdvancement = next
          if (mayOpenSaveGateFromAdvancement(next)) sim.settle('advancement', persisted)
        }
      }
      return sim.save('interval', reading)
    },
    advanceTimeout(reading) {
      if (!sim.seekPending) return null
      const persisted = sim.persisted(reading)
      if (!maySettleFromPlayingTimeout(persisted, target, sim.playbackHasAdvanced)) return null
      sim.settle(isGenuineZeroResume(persisted, target) ? 'genuine-zero' : 'already-advanced', persisted)
      return null
    },
    // save() returns early until positionSettled; pause/ENDED, visibilitychange,
    // pagehide, the periodic PLAYING tick and cleanup all call this same gate.
    save(kind, reading) {
      if (!sim.settled) return null
      const seconds = sim.persisted(reading)
      if (!maySavePersistedPosition(seconds, target, sim.playbackHasAdvanced)) return null
      sim.stored = seconds
      sim.saves.push({kind, seconds})
      return seconds
    },
  }
  return sim
}

test('seeded invariant: nonzero resume points are never flushed to 0 before a valid settle', () => {
  const readings = [null, 0, 0.25, 0.4, 0.5, 0.75, 0.99, 1, 1.2, 2, 5, 100]
  const targets = [1, 2, 100, 0]
  const rand = seededRandom(0x7ee5eed)
  const pick = values => values[Math.floor(rand() * values.length)]
  let settledByAdvancement = 0
  let blockedZeroFlushes = 0

  for (let sequence = 0; sequence < 400; sequence++) {
    const target = targets[sequence % targets.length]
    const sim = createResumeSimulator(target, 600)
    const label = `sequence=${sequence}, target=${target}`
    const samples = Array.from({length: 3 + Math.floor(rand() * 12)}, () => pick(readings))

    sim.onReady(samples[0])
    sim.arm(samples[1], rand() < 0.75)

    for (const reading of samples.slice(2)) {
      sim.interval(reading)
      for (const kind of ['pause', 'ended', 'visibilitychange', 'pagehide']) {
        const saved = sim.save(kind, reading)
        // While the resume target is nonzero and unsettled, no flush may save
        // anything below that target's whole-second floor.
        if (!sim.settled && target > 0) {
          assert.equal(saved, null, `${label}: ${kind} saved before a valid settle`)
          assert.ok(sim.stored >= target, `${label}: ${kind} lowered the stored floor`)
        }
        if (saved === null && sim.persisted(reading) === 0 && !sim.settled) blockedZeroFlushes++
      }
      sim.advanceTimeout(reading)
      if (!sim.settled) {
        assert.equal(sim.stored, target, `${label}: an unsettled flush lowered the stored resume point`)
      }
    }

    // Cleanup flush with a startup zero: harmless only after a valid settle.
    sim.save('cleanup', 0)
    if (!sim.settled && target > 0) {
      assert.equal(sim.stored, target, `${label}: a startup zero overwrote the resume point`)
    }
    if (sim.settled) {
      // Once the gate is validly open, a deliberate seek to zero may be saved.
      assert.equal(sim.save('deliberate-zero', 0), 0, `${label}: a post-settle zero must be saveable`)
      assert.equal(sim.stored, 0)
    }
    if (sim.settleReason === 'advancement') settledByAdvancement++
  }

  assert.ok(settledByAdvancement > 0, 'random sequences must exercise the advancement fallback')
  assert.ok(blockedZeroFlushes > 0, 'random sequences must exercise blocked zero flushes')

  // Liveness: for any target (including 0), sustained whole-second advancement
  // after a typical unavailable prime must eventually settle and save a
  // whole-second value (never null).
  for (const target of [0, 1, 2, 100]) {
    const sim = createResumeSimulator(target, 600)
    const label = `liveness target=${target}`
    sim.onReady(null) // initial getCurrentTime unavailable
    sim.arm(null, true) // prime bounded recovery
    assert.equal(sim.settled, false, `${label}: an unavailable sample must not settle`)
    let lastReading = null
    let saved = null
    for (let reading = 2; reading <= 2 + ADVANCING_TICKS_REQUIRED + 1; reading++) {
      lastReading = reading
      saved = sim.interval(reading)
      if (sim.settled) break
    }
    assert.equal(sim.settled, true, `${label}: whole-second advancement must settle`)
    assert.ok(Number.isInteger(saved) && saved >= 1,
      `${label}: the settling tick must save a persisted whole second, got ${saved}`)
    const later = sim.save('liveness', lastReading)
    assert.ok(later !== null && Number.isInteger(later) && later >= 1,
      `${label}: a later save must return a persisted whole-second value, got ${later}`)
  }
})

test('the shared settle helpers reject subsecond and unavailable readings', () => {
  const target = 100
  let tracker = primeAdvancement(0.25)
  for (const reading of [0.25, 0.4, 0.5, 0.75, 0.99]) {
    const result = recordAdvancementReading(tracker, reading)
    tracker = result.tracker
    assert.equal(result.persisted, 0, `reading=${reading}: subsecond persists as zero`)
    assert.equal(result.advanced, false)
    assert.equal(mayOpenSaveGateFromAdvancement(result), false)
    assert.equal(maySettleFromPlayingTimeout(result.persisted, target, false), false)
    assert.equal(maySavePersistedPosition(result.persisted, target, false), false)
  }

  // A whole second primes the tracker; two increasing whole-second ticks are
  // required before the gate opens for a nonzero target.
  const primed = recordAdvancementReading(tracker, 1.2)
  assert.equal(mayOpenSaveGateFromAdvancement(primed), false)
  const firstTick = recordAdvancementReading(primed.tracker, 2.2)
  assert.equal(mayOpenSaveGateFromAdvancement(firstTick), false)
  const secondTick = recordAdvancementReading(firstTick.tracker, 3.2)
  assert.equal(secondTick.advanced, true)
  assert.equal(mayOpenSaveGateFromAdvancement(secondTick), true)
  // A zero resume target is not excluded: confirmed whole-second advancement
  // may open the gate there too, because nothing is stored to overwrite.
  assert.equal(mayOpenSaveGateFromAdvancement(secondTick), true)
  assert.equal(maySavePersistedPosition(secondTick.persisted, target, true), true)

  const unavailable = recordAdvancementReading(primeAdvancement(null), null)
  assert.equal(unavailable.persisted, null)
  assert.equal(unavailable.advanced, false)
  assert.equal(mayOpenSaveGateFromAdvancement(unavailable), false)
  assert.equal(maySettleFromPlayingTimeout(null, target, false), false)
  assert.equal(maySettleFromPlayingTimeout(0, 0, false), true)
  assert.equal(maySettleFromPlayingTimeout(0, target, true), true)
})

test('0.25 -> 0.50 -> 0.75 cannot settle or save 0 against a nonzero resume point', () => {
  for (const target of [1, 100]) {
    const sim = createResumeSimulator(target, 600)
    assert.equal(sim.onReady(0), true, 'a nonzero stored resume point needs a seek')
    sim.arm(0.25, true)
    assert.equal(sim.tracker.lastPersisted, null, 'a subsecond prime is not whole-second evidence')

    for (const reading of [0.25, 0.5, 0.75]) {
      assert.equal(resumePositionReached(persistedPositionSeconds(reading), target), false)
      const result = recordAdvancementReading(primeAdvancement(0.25), reading)
      assert.equal(result.advanced, false)
      assert.equal(mayOpenSaveGateFromAdvancement(result), false)
      assert.equal(maySettleFromPlayingTimeout(result.persisted, target, false), false)
      sim.interval(reading)
      sim.advanceTimeout(reading)
      for (const kind of ['pause', 'ended', 'visibilitychange', 'pagehide', 'cleanup']) {
        assert.equal(sim.save(kind, reading), null, `${kind} must not save a startup zero`)
      }
      assert.equal(sim.settled, false, `target=${target}, reading=${reading}: subsecond ticks must not settle`)
      assert.equal(sim.stored, target)
    }
    assert.equal(sim.settleReason, null)
    assert.equal(persistedPositionSeconds(0.75), 0)

    // Whole-second advancement is still allowed to settle (target 1 would be
    // reached at 1.2 via resumePositionReached, so check the fallback at 100).
    if (target === 100) {
      sim.interval(1.2) // primes persisted 1
      sim.interval(2.2) // first increasing whole-second tick
      assert.equal(sim.settled, false)
      sim.interval(3.2) // second tick opens the gate
      assert.equal(mayOpenSaveGateFromAdvancement(sim.lastAdvancement), true)
      assert.equal(sim.settled, true)
      assert.equal(sim.settleReason, 'advancement')
      assert.equal(sim.save('visibilitychange', 0), 0, 'a later deliberate zero is eligible')
      assert.equal(sim.stored, 0)
    }
  }
})

test('target 0 settles via advancement and saves on 2 -> 3 -> 4 after an unavailable first sample', () => {
  const sim = createResumeSimulator(0, 600)
  assert.equal(sim.target, 0)
  // The initial getCurrentTime is unavailable: the seek stays pending and
  // bounded recovery is primed with a null reading.
  assert.equal(sim.onReady(null), true, 'an unavailable first sample still needs a settle path')
  sim.arm(null, true)
  assert.equal(sim.playbackAdvancing, true)
  assert.equal(sim.tracker.lastPersisted, null, 'an unavailable prime carries no whole second')
  assert.equal(sim.settled, false)
  assert.equal(sim.interval(null), null, 'a later unavailable sample must not settle or save')
  assert.equal(sim.settled, false)

  // First readable samples are already past one second: 2 -> 3 -> 4.
  sim.interval(2)
  assert.equal(sim.settled, false, 'the first whole-second reading only primes the tracker')
  sim.interval(3)
  assert.equal(sim.settled, false, 'one increasing whole-second tick is not enough')
  const saved = sim.interval(4)
  assert.equal(sim.settled, true, 'two increasing whole-second ticks must settle a zero target')
  assert.equal(sim.settleReason, 'advancement')
  assert.equal(mayOpenSaveGateFromAdvancement(sim.lastAdvancement), true)
  assert.equal(saved, 4, 'the advancing whole-second reading is persisted')
  assert.equal(sim.stored, 4)

  // After the valid settle, a later deliberate seek to 0 may still be saved.
  assert.equal(sim.save('deliberate-zero', 0), 0)
  assert.equal(sim.stored, 0)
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
