import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  NEW_RECORDING_WINDOW_HOURS, continueLabel, findContinueTarget, formatDurationLabel, formatPlaybackTime,
  recordingAriaLabel, recordingBadge, recordingStateLabel, recordingVisibleAt, rememberContinuePlayback,
} from '../progress/learner.ts'
import { youtubeThumbnailUrl } from '../app/(learner)/_components/video-lesson-url.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const now = Date.parse('2026-12-01T12:00:00.000Z')
const hoursAgo = hours => new Date(now - hours * 60 * 60 * 1000).toISOString()

test('playback times use m:ss under ten minutes, mm:ss under an hour, then h:mm:ss', () => {
  assert.equal(formatPlaybackTime(0), '0:00')
  assert.equal(formatPlaybackTime(245), '4:05')
  assert.equal(formatPlaybackTime(599), '9:59')
  assert.equal(formatPlaybackTime(600), '10:00')
  assert.equal(formatPlaybackTime(760), '12:40')
  assert.equal(formatPlaybackTime(3599), '59:59')
  assert.equal(formatPlaybackTime(3600), '1:00:00')
  assert.equal(formatPlaybackTime(3723), '1:02:03')
  for (const value of [-1, NaN, Infinity, '120', null, undefined]) {
    assert.equal(formatPlaybackTime(value), null)
  }
})

test('unknown or empty durations are omitted, never a fake 0:00', () => {
  assert.equal(formatDurationLabel(760), '12:40')
  assert.equal(formatDurationLabel(3723), '1:02:03')
  for (const value of [0, -5, 1.5, NaN, Infinity, '760', null, undefined]) {
    assert.equal(formatDurationLabel(value), null)
  }
})

test('the continue target needs a saved position greater than zero and an incomplete lesson', () => {
  const lessons = [{id: 1, title: 'פתיחה'}, {id: 2, title: 'נשימה'}]
  assert.equal(findContinueTarget(lessons, [], [
    {lessonId: 1, positionSeconds: 0},
    {lessonId: 2, positionSeconds: 0},
  ]), null)
  assert.equal(findContinueTarget(lessons, [], [{lessonId: 2, positionSeconds: null}]), null)

  const target = findContinueTarget(lessons, [], [{lessonId: 2, positionSeconds: 12 * 60 + 40}])
  assert.equal(target?.lesson.id, 2)
  assert.equal(target?.positionSeconds, 760)
  assert.equal(target?.timeLabel, '12:40')

  assert.equal(findContinueTarget(lessons, [2], [{lessonId: 2, positionSeconds: 760}]), null)
  assert.equal(findContinueTarget(lessons, [], [{lessonId: 99, positionSeconds: 760}]), null)
})

test('the continue target prefers the newest captured position, then the newest view', () => {
  const lessons = [{id: 1, title: 'א'}, {id: 2, title: 'ב'}, {id: 3, title: 'ג'}]
  const target = findContinueTarget(lessons, [], [
    {lessonId: 1, positionSeconds: 100, lastPositionCapturedAt: hoursAgo(5)},
    {lessonId: 2, positionSeconds: 200, lastPositionCapturedAt: hoursAgo(1)},
    {lessonId: 3, positionSeconds: 300, lastViewedAt: hoursAgo(2)},
  ])
  assert.equal(target?.lesson.id, 2)

  const byView = findContinueTarget(lessons, [], [
    {lessonId: 1, positionSeconds: 100, lastViewedAt: hoursAgo(6)},
    {lessonId: 3, positionSeconds: 300, lastViewedAt: hoursAgo(3)},
  ])
  assert.equal(byView?.lesson.id, 3)
})

test('a live position save refreshes the continue record, not only savedPositions', () => {
  // Source contract: onPosition moves the playback record together with the position.
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /const \[continuePlayback, setContinuePlayback\] = useState<readonly ContinuePlayback\[\]>\(playback\)/)
  assert.match(video, /new Map\(continuePlayback\.map\(record => \[record\.lessonId, record\]\)\)/)
  assert.doesNotMatch(video, /new Map\(playback\.map\(record => \[record\.lessonId, record\]\)\)/)
  assert.match(video, /setContinuePlayback\(current => rememberContinuePlayback\(current, lessonId, seconds,\s*new Date\(capturedAt\)\.toISOString\(\)\)\)/)
  // The player forwards the capture time it already produced for the position POST.
  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(player, /const capturedAt = captureClock\.capture\(now\)/)
  assert.match(player, /onPositionRef\.current\(lessonId, seconds, capturedAt\)/)

  // The record carries the new capture timestamp, so recency follows at once.
  const lessons = [{id: 1, title: 'א'}, {id: 2, title: 'ב'}]
  const initial = [{lessonId: 1, positionSeconds: 120, lastPositionCapturedAt: hoursAgo(5), lastViewedAt: hoursAgo(5)}]
  assert.equal(findContinueTarget(lessons, [], initial)?.lesson.id, 1)
  const watched = rememberContinuePlayback(initial, 2, 90, hoursAgo(0))
  assert.equal(watched[1].lessonId, 2)
  assert.equal(watched[1].positionSeconds, 90)
  assert.equal(watched[1].lastPositionCapturedAt, hoursAgo(0))
  assert.equal(findContinueTarget(lessons, [], watched)?.lesson.id, 2, 'lesson B wins without a reload')
  assert.equal(watched[0].lastViewedAt, hoursAgo(5), 'an existing record keeps its view time')
  assert.equal(rememberContinuePlayback(watched, 2, 90, hoursAgo(0)), watched, 'an identical save keeps the array identity')
})

test('the my-courses card resolves its continue target like the course page, falling back to resumeLessonId only for the CTA', () => {
  const learn = source('app/(learner)/learn/page.tsx')
  assert.match(learn, /import \{ findContinueTarget, type ContinuePlayback \} from/)
  // Per-course playback in the same ContinuePlayback shape the course page builds.
  assert.match(learn, /normalizePositionSeconds\(row\.last_position_seconds\)/)
  assert.match(learn, /lessonId: row\.lesson_id, positionSeconds/)
  assert.match(learn, /lastPositionCapturedAt: row\.last_position_captured_at\?\.toISOString\(\) \?\? null/)
  assert.match(learn, /lastViewedAt: row\.last_viewed_at\?\.toISOString\(\) \?\? null/)
  assert.match(learn, /findContinueTarget\(playableLessons, summary\.completedLessonIds, playbackByCourse\.get\(course\.id\) \?\? \[\]\)/)
  // The lesson the learner last opened at 0:00 can no longer pick the minute or the lesson.
  assert.doesNotMatch(learn, /playbackSeconds\.get\(summary\.resumeLessonId\)/)
  assert.doesNotMatch(learn, /lessonPlaybackSeconds\(/)
  // Without a saved minute the card still resumes the last opened lesson — video
  // included — so a viewed recording reads "המשך לקורס", never "כניסה לקורס".
  assert.match(learn, /const resumeLessonId = summary\.complete\s*\? null : continueTarget\?\.lesson\.id \?\? summary\.resumeLessonId/)
  assert.doesNotMatch(learn, /continueTarget\?\.lesson\.id \?\? \(video/)
  assert.doesNotMatch(learn, /video \? null : summary\.resumeLessonId/)
  // The minute and the thumbnail hint still come only from continueTarget, so
  // "המשך מאיפה שעצרתי" needs a saved minute greater than zero.
  assert.match(learn, /const resumePositionSeconds = summary\.complete \? 0 : continueTarget\?\.positionSeconds \?\? 0/)
  assert.match(learn, /const resumeLesson = summary\.complete \? null : continueTarget\?\.lesson \?\? null/)
  assert.match(learn, /resumeLessonId=\{resumeLessonId\} resumePositionSeconds=\{resumePositionSeconds\}/)
  assert.match(learn, /resumeLesson=\{resumeLesson\} video=\{video\}/)
})

test('recording badges are mutually exclusive: watched, in progress, then new', () => {
  const recent = {publishAt: hoursAgo(1), createdAt: hoursAgo(72)}
  assert.equal(recordingBadge({completed: true, status: 'in_progress', positionSeconds: 40, ...recent, now}), 'completed')
  assert.equal(recordingBadge({completed: false, status: 'in_progress', positionSeconds: 0, ...recent, now}), 'in_progress')
  assert.equal(recordingBadge({completed: false, status: 'not_started', positionSeconds: 40, ...recent, now}), 'in_progress')
  assert.equal(recordingBadge({completed: false, status: 'in_progress', ...recent, now}), 'in_progress')
  assert.equal(recordingBadge({completed: false, status: 'not_started', positionSeconds: 0, ...recent, now}), 'new')
  assert.equal(recordingBadge({completed: false, ...recent, now}), 'new')
})

test('the new badge uses a 48-hour window from publishAt, otherwise createdAt', () => {
  assert.equal(NEW_RECORDING_WINDOW_HOURS, 48)
  const createdAt = hoursAgo(1)
  assert.equal(recordingBadge({completed: false, publishAt: hoursAgo(47), createdAt: hoursAgo(100), now}), 'new')
  assert.equal(recordingBadge({completed: false, publishAt: hoursAgo(49), createdAt, now}), null,
    'publishAt wins over a newer createdAt')
  assert.equal(recordingBadge({completed: false, publishAt: null, createdAt: hoursAgo(47), now}), 'new')
  assert.equal(recordingBadge({completed: false, publishAt: null, createdAt: hoursAgo(49), now}), null)
  assert.equal(recordingBadge({completed: false, publishAt: new Date(now + 60_000).toISOString(), now}), null)
  assert.equal(recordingVisibleAt(hoursAgo(3), hoursAgo(1)), Date.parse(hoursAgo(3)))
  assert.equal(recordingVisibleAt(null, hoursAgo(1)), Date.parse(hoursAgo(1)))
})

test('the video course wires live badge status from the progress result, not only statuses', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /const \[liveStatuses, setLiveStatuses\] = useState\(statuses\)/)
  assert.match(video, /status: liveStatuses\[lesson\.id\]/)
  assert.doesNotMatch(video, /status: statuses\[lesson\.id\]/)
  assert.match(video, /onStatus=\{\(lessonId, status\) => setLiveStatuses\(current => \(\{\.\.\.current, \[lessonId\]: status\}\)\)\}/)
  const progress = source('app/(learner)/_components/lesson-progress.tsx')
  assert.match(progress, /onStatusRef\.current\?\.\(lessonId, result\.status\)/)
  assert.match(progress, /onSummaryRef\.current\?\.\(result\.summary\)/)
  assert.match(progress, /setComplete\(result\.status === 'completed'\)/)

  // A successful view at 0:00 (and an undo) shows the in-progress label; completion shows the completed one.
  const recent = {publishAt: hoursAgo(1), createdAt: hoursAgo(72)}
  assert.equal(recordingBadge({completed: false, status: 'in_progress', positionSeconds: 0, ...recent, now}), 'in_progress')
  assert.equal(recordingStateLabel('in_progress'), 'בצפייה')
  assert.equal(recordingBadge({completed: true, status: 'completed', positionSeconds: 0, ...recent, now}), 'completed')
  assert.equal(recordingStateLabel('completed'), 'הושלם')
})

test('badge labels and accessible names use the approved Hebrew copy', () => {
  assert.equal(recordingStateLabel('completed'), 'הושלם')
  assert.equal(recordingStateLabel('in_progress'), 'בצפייה')
  assert.equal(recordingStateLabel('new'), 'חדש')
  assert.equal(recordingAriaLabel('נשימה', 'in_progress', '12:40'), 'נשימה, בצפייה, 12:40')
  assert.equal(recordingAriaLabel('נשימה', null, null), 'נשימה')
  assert.equal(continueLabel('נשימה', '4:05'), 'להמשיך: נשימה · מ-4:05')
})

test('the YouTube thumbnail is derived from the video id without an API key', () => {
  assert.equal(youtubeThumbnailUrl('dQw4w9WgXcQ'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
  for (const value of ['', 'short', 'dQw4w9WgXc!', 'dQw4w9WgXcQx']) assert.equal(youtubeThumbnailUrl(value), null)
})

test('the duration cache is additive, nullable, and filled by the existing player', () => {
  const migration = source('migrations/20261201_090000_lesson_duration_seconds.ts')
  assert.match(migration, /ALTER TABLE "lessons" ADD COLUMN "duration_seconds" integer/)
  assert.doesNotMatch(migration, /NOT NULL/i)
  assert.match(migration, /DROP COLUMN "duration_seconds"/)

  const player = source('app/(learner)/_components/youtube-player.tsx')
  assert.match(player, /normalizeDurationSeconds\(raw\)/)
  assert.match(player, /instance\.getDuration\(\)/)
  assert.match(player, /\/api\/lesson-duration/)

  const endpoint = source('progress/endpoints.ts')
  assert.match(endpoint, /\{path: '\/lesson-duration', method: 'post', handler: duration\}/)

  const collection = source('collections/index.ts')
  assert.match(collection, /name: 'durationSeconds'/)
  assert.match(collection, /readOnly: true/)
})

test('writeLessonDuration locks only the target lesson, never the released set', () => {
  const postgres = source('progress/postgres.ts')
  const start = postgres.indexOf('export async function writeLessonDuration')
  const end = postgres.indexOf('export type ProgressResult')
  assert.ok(start >= 0 && end > start, 'the duration writer is in the source')
  const body = postgres.slice(start, end)

  // No FOR SHARE over every released lesson: two concurrent duration writes in
  // one course must not queue on each other's lock set and deadlock.
  assert.doesNotMatch(body, /releasedLessonProgressSnapshot/)
  assert.doesNotMatch(body, /FOR SHARE OF l/)
  assert.equal((body.match(/FOR UPDATE/g) ?? []).length, 1, 'exactly one write lock')
  assert.match(body, /FOR UPDATE OF l/)

  // The locked lesson must still be released to this learner right now.
  // Publication/release comes from central visibility delegation (no inline SQL).
  assert.match(body, /l\.id=\$1 AND l\.course_id=\$2/)
  assert.match(body, /const viewer = await learnerViewer\(db, actor\.id\)/)
  assert.match(body, /const targetParameters = \[lessonId, courseId\]/)
  assert.match(body, /visibilitySql\(courseContent, \{ alias: 'c', form: 'released', parameters: targetParameters \}, viewer\)/)
  assert.match(body, /visibilitySql\(lessonContent, \{ alias: 'l', form: 'released', parameters: targetParameters \}, viewer\)/)
  assert.match(body, /WHERE l\.id=\$1 AND l\.course_id=\$2 AND \$\{visibilitySql\(courseContent/)
  assert.doesNotMatch(body, /c\.state\s*=\s*'published'/)
  assert.doesNotMatch(body, /l\.publish_at\s+IS\s+NULL/)

  // Access checks, the survey gate and duration normalization are unchanged.
  assert.match(body, /NOT disabled FOR SHARE/)
  // Grant uses central course visibility delegation (shared bindings) and locks enrollment+course only.
  assert.match(body, /const grantParameters = \[actor\.id, courseId\]/)
  assert.match(body, /e\.revoked_at IS NULL AND e\.user_id=\$1 AND e\.course_id=\$2 AND \$\{visibilitySql\(courseContent, \{ alias: 'c', form: 'released', parameters: grantParameters \}, viewer\)\} FOR SHARE OF e,c/)
  assert.match(body, /readLearnerSurvey\(db, actor\.id, courseId\)/)
  assert.match(body, /actor\.role !== 'learner'/)
  assert.match(body, /normalizeDurationSeconds\(durationSeconds\)/)
  assert.match(body, /duration_seconds IS NULL OR duration_seconds <> \$1/)
})
