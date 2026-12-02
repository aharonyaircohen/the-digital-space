export const progressStatuses = ['not_started', 'in_progress', 'completed'] as const
export type ProgressStatus = typeof progressStatuses[number]
export const progressActions = ['view', 'complete', 'undo'] as const
export type ProgressAction = typeof progressActions[number]
export type LessonProgress = {
  status: ProgressStatus
  firstViewedAt: string | null
  completedAt: string | null
  lastViewedAt: string | null
}
type Lesson = { id: number; position: number; published: boolean }
type ProgressRow = LessonProgress & { lessonId: number }

// Auto-marking a lesson watched at a percentage is not enabled yet. Keep the
// ratio at 0 until the product decision is made; (0, 1] would enable it.
export const AUTO_MARK_WATCHED_RATIO = 0
export function autoMarkWatchedEnabled() {
  return AUTO_MARK_WATCHED_RATIO > 0 && AUTO_MARK_WATCHED_RATIO <= 1
}

const MAX_POSITION_SECONDS = 43_200
// A cached YouTube duration is only a display hint; accept up to a full day and
// treat zero/unknown as missing so the list never renders a fake `0:00`.
const MAX_DURATION_SECONDS = 86_400

export function normalizePositionSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_POSITION_SECONDS
    ? value : null
}

// The IFrame API does not guarantee an integer reading (760.5), so floor a
// finite number first and then apply the bounds: a subsecond reading floors
// to 0 and is still unknown, and non-numbers/NaN/Infinity stay rejected.
export function normalizeDurationSeconds(value: unknown): number | null {
  const whole = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : null
  return whole !== null && whole > 0 && whole <= MAX_DURATION_SECONDS ? whole : null
}

export function resumeSeconds(saved: unknown, duration?: unknown): number {
  const position = normalizePositionSeconds(saved)
  if (position === null || position <= 0) return 0
  // A fractional duration is floored before the tail check: a 600.9s video
  // behaves like a 600s one, so 595s is already inside the final five seconds.
  const knownDuration = normalizeDurationSeconds(duration)
  // Without a known duration the tail cannot be detected, so the saved
  // position is kept as is (0/NaN/Infinity/strings/negative/null are unknown).
  if (knownDuration === null) return Math.floor(position)
  // Starting inside the final five seconds would end (and auto-next) immediately.
  if (position >= knownDuration - 5) return 0
  return Math.floor(position)
}

// Persistence writes whole seconds, so startup and settle checks must use the
// same floor: a subsecond reading (e.g. 0.5) floors to 0 and is a startup zero.
export function persistedPositionSeconds(reading: number): number | null {
  return normalizePositionSeconds(Math.floor(reading))
}

// Compare whole seconds to whole seconds: a reading that floors to 0 cannot
// settle a nonzero resume target even when it is inside the 1s tolerance.
export function resumePositionReached(persisted: number | null, target: number): boolean {
  if (persisted === null) return false
  return target > 0
    ? persisted >= 1 && Math.abs(persisted - target) <= 1
    : Math.abs(persisted - target) <= 1
}

// Bounded recovery also compares whole seconds, never raw floats. Increasing
// subsecond samples (0.25 -> 0.5 -> 0.75) all persist as 0 and must not open
// the zero-save gate for a nonzero resume point.
export const ADVANCING_TICKS_REQUIRED = 2

export type AdvancementTracker = {lastPersisted: number | null; ticks: number}

export function primeAdvancement(reading: number | null): AdvancementTracker {
  const persisted = reading === null ? null : persistedPositionSeconds(reading)
  return {lastPersisted: persisted !== null && persisted >= 1 ? persisted : null, ticks: 0}
}

export type AdvancementReading = {tracker: AdvancementTracker; advanced: boolean; persisted: number | null}

export function recordAdvancementReading(
  tracker: AdvancementTracker, reading: number | null,
): AdvancementReading {
  const persisted = reading === null ? null : persistedPositionSeconds(reading)
  // A reading that persists as 0 is a startup zero, not proof of advancement,
  // however many increasing subsecond samples precede it.
  if (persisted === null || persisted < 1) return {tracker, advanced: false, persisted}
  if (tracker.lastPersisted === null) {
    return {tracker: {lastPersisted: persisted, ticks: 0}, advanced: false, persisted}
  }
  if (persisted <= tracker.lastPersisted) return {tracker, advanced: false, persisted}
  const ticks = tracker.ticks + 1
  return {tracker: {lastPersisted: persisted, ticks}, advanced: ticks >= ADVANCING_TICKS_REQUIRED, persisted}
}

// The advancement fallback is the only way bounded recovery may open the
// zero-save gate. Require the required whole-second ticks AND a sample that
// persists as >= 1, so 0.25 -> 0.5 -> 0.75 can never settle any target. A zero
// resume target is allowed as well: there is nothing stored to overwrite, so
// confirmed whole-second advancement (e.g. 2 -> 3 -> 4 after an unavailable
// first sample) may open the gate and settle. The target itself no longer
// gates anything, so it is not a parameter.
export function mayOpenSaveGateFromAdvancement(result: AdvancementReading): boolean {
  return result.advanced && result.persisted !== null && result.persisted >= 1
}

export function isGenuineZeroResume(persisted: number | null, target: number): boolean {
  return target === 0 && persisted === 0
}

// The 5s PLAYING fallback settles only if a valid path already opened the gate
// or the resume target is genuinely zero. A stale/unavailable sample, or a
// startup zero against a nonzero target, must leave the gate closed.
export function maySettleFromPlayingTimeout(
  persisted: number | null, target: number, playbackHasAdvanced: boolean,
): boolean {
  return playbackHasAdvanced || isGenuineZeroResume(persisted, target)
}

// A flush may only write a persisted zero after a valid settle, or when the
// resume point itself is genuinely zero. Positive whole seconds are unchanged.
export function maySavePersistedPosition(
  seconds: number | null, target: number, playbackHasAdvanced: boolean,
): boolean {
  if (seconds === null) return false
  if (seconds > 0) return true
  return playbackHasAdvanced || isGenuineZeroResume(seconds, target)
}

export function progressTotals(completed: number, total: number) {
  return {completed, total, percent: total ? Math.floor(completed * 100 / total) : 0, complete: total > 0 && completed === total}
}

export function summarizeProgress(lessons: readonly Lesson[], rows: readonly ProgressRow[]) {
  const ordered = lessons.filter(lesson => lesson.published).sort((a, b) => a.position - b.position || a.id - b.id)
  const byLesson = new Map(rows.map(row => [row.lessonId, row]))
  const completedLessonIds = ordered.filter(lesson => byLesson.get(lesson.id)?.status === 'completed').map(lesson => lesson.id)
  let resume: {id: number; at: string} | undefined
  for (const lesson of ordered) {
    const row = byLesson.get(lesson.id)
    if (row?.status === 'completed' || !row?.lastViewedAt) continue
    if (!resume || row.lastViewedAt > resume.at) resume = {id: lesson.id, at: row.lastViewedAt}
  }
  return {...progressTotals(completedLessonIds.length, ordered.length), completedLessonIds, resumeLessonId: resume?.id ?? null}
}

export type ProgressSummary = ReturnType<typeof summarizeProgress>
export type CompletionEvent = 'lesson_completed' | 'course_completed'

export function transitionProgress(previous: LessonProgress | undefined, action: ProgressAction, now: string): LessonProgress | undefined {
  if (action === 'undo') {
    if (previous?.status !== 'completed') return previous
    return {...previous, status: 'in_progress', completedAt: null}
  }
  if (action === 'complete' && previous?.status === 'completed') return previous
  const status = action === 'complete' ? 'completed' : previous?.status === 'completed' ? 'completed' : 'in_progress'
  return {
    status, firstViewedAt: previous?.firstViewedAt ?? now,
    completedAt: action === 'complete' ? now : previous?.completedAt ?? null,
    lastViewedAt: action === 'view' ? now : previous?.lastViewedAt ?? now,
  }
}

export function completionEventCandidates(
  {userId, courseId, lessonId}: {userId: number; courseId: number; lessonId: number},
  before: ProgressStatus, after: ProgressStatus, wasComplete: boolean, isComplete: boolean,
): {type: CompletionEvent; idempotencyKey: string}[] {
  if (before === 'completed' || after !== 'completed') return []
  const lesson = {type: 'lesson_completed' as const, idempotencyKey: `lesson_completed:${userId}:${lessonId}`}
  return !wasComplete && isComplete
    ? [lesson, {type: 'course_completed', idempotencyKey: `course_completed:${userId}:${courseId}`}]
    : [lesson]
}
