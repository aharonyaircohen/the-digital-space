/**
 * Pure learner-facing progress helpers: resume target, recording badges and
 * the display formats used by the course page and the my-courses cards.
 * The visible timestamp is injected so tests can freeze the clock.
 */

export const NEW_RECORDING_WINDOW_HOURS = 48
const HOUR_MS = 60 * 60 * 1000

function positiveWholeSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

function timestamp(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const millis = typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(millis) ? millis : null
}

const pad = (value: number) => String(value).padStart(2, '0')

/**
 * `m:ss` under ten minutes, `mm:ss` under an hour and `h:mm:ss` from an hour.
 * A whole zero formats as `0:00`; callers hide unknown or non-positive durations.
 */
export function formatPlaybackTime(seconds: unknown): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remainder = total % 60
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(remainder)}` : `${minutes}:${pad(remainder)}`
}

/** Unknown or empty durations are omitted rather than shown as a fake `0:00`. */
export function formatDurationLabel(seconds: unknown): string | null {
  const whole = positiveWholeSeconds(seconds)
  return whole === null ? null : formatPlaybackTime(whole)
}

export type ContinueLesson = { id: number; title: string }
export type ContinuePlayback = {
  lessonId: number
  positionSeconds?: number | null
  lastPositionCapturedAt?: string | null
  lastViewedAt?: string | null
}
export type ContinueTarget<T extends ContinueLesson = ContinueLesson> = {
  lesson: T
  positionSeconds: number
  timeLabel: string
}

/**
 * The most recent incomplete published recording with a saved position > 0.
 * Capture time decides recency; a missing capture falls back to last viewed,
 * and an equal timestamp prefers the later position.
 */
export function findContinueTarget<T extends ContinueLesson>(
  lessons: readonly T[],
  completedLessonIds: readonly number[],
  playback: readonly ContinuePlayback[],
): ContinueTarget<T> | null {
  const completed = new Set(completedLessonIds)
  const byId = new Map(lessons.map(lesson => [lesson.id, lesson]))
  let best: { lesson: T; seconds: number; at: number } | null = null
  for (const record of playback) {
    const lesson = byId.get(record.lessonId)
    if (!lesson || completed.has(lesson.id)) continue
    const seconds = positiveWholeSeconds(record.positionSeconds)
    if (seconds === null) continue
    const at = timestamp(record.lastPositionCapturedAt) ?? timestamp(record.lastViewedAt) ?? -Infinity
    if (!best || at > best.at || (at === best.at && seconds > best.seconds)) {
      best = { lesson, seconds, at }
    }
  }
  if (!best) return null
  return { lesson: best.lesson, positionSeconds: best.seconds, timeLabel: formatPlaybackTime(best.seconds) as string }
}

/**
 * One lesson's continue record after a live position save. The position and
 * its capture time move together (a first save appends the record), so
 * `findContinueTarget` sees the watched lesson as the newest without a reload.
 */
export function rememberContinuePlayback(
  records: readonly ContinuePlayback[],
  lessonId: number,
  positionSeconds: number,
  lastPositionCapturedAt: string,
): readonly ContinuePlayback[] {
  const index = records.findIndex(record => record.lessonId === lessonId)
  if (index === -1) return [...records, {lessonId, positionSeconds, lastPositionCapturedAt}]
  const current = records[index]
  if (current.positionSeconds === positionSeconds && current.lastPositionCapturedAt === lastPositionCapturedAt) return records
  const next = records.slice()
  next[index] = {...current, positionSeconds, lastPositionCapturedAt}
  return next
}

export type RecordingBadge = 'completed' | 'in_progress' | 'new'

/** `publishAt` is the learner-visible moment; otherwise the lesson creation date. */
export function recordingVisibleAt(publishAt: unknown, createdAt: unknown): number | null {
  return timestamp(publishAt) ?? timestamp(createdAt)
}

/**
 * Mutually exclusive state, in order: watched, in progress, new.
 * New is only for a recording that became visible in the last 48 hours and
 * that the learner has not started.
 */
export function recordingBadge({ completed, status, positionSeconds, publishAt, createdAt, now, windowHours = NEW_RECORDING_WINDOW_HOURS }: {
  completed: boolean
  status?: string | null
  positionSeconds?: number | null
  publishAt?: string | null
  createdAt?: string | null
  now: number
  windowHours?: number
}): RecordingBadge | null {
  if (completed) return 'completed'
  if (status === 'in_progress' || positiveWholeSeconds(positionSeconds) !== null) return 'in_progress'
  const visibleAt = recordingVisibleAt(publishAt, createdAt)
  if (visibleAt === null) return null
  const age = now - visibleAt
  if (age < 0 || age > windowHours * HOUR_MS) return null
  return 'new'
}

export function recordingStateLabel(badge: RecordingBadge): string {
  if (badge === 'completed') return 'הושלם'
  if (badge === 'in_progress') return 'בצפייה'
  return 'חדש'
}

export type RecordingAriaLabelOptions = {
  index?: number
  current?: boolean
}

export function recordingAriaLabel(
  title: string,
  badge: RecordingBadge | null,
  durationLabel: string | null,
  options?: RecordingAriaLabelOptions,
): string {
  if (options === undefined) {
    const parts = [title]
    if (badge) parts.push(recordingStateLabel(badge))
    if (durationLabel) parts.push(durationLabel)
    return parts.join(', ')
  }
  const parts: string[] = []
  if (typeof options.index === 'number') parts.push(String(options.index))
  parts.push(title)
  if (durationLabel) parts.push(durationLabel)
  if (badge === 'in_progress' || badge === 'new') parts.push(recordingStateLabel(badge))
  if (options.current) parts.push('שיעור נוכחי')
  if (badge === 'completed') parts.push(recordingStateLabel(badge))
  return parts.join(' ')
}

/** The approved wording shared by the course continue card and the library hint. */
export function continueLabel(title: string, timeLabel: string): string {
  return `להמשיך: ${title} · מ-${timeLabel}`
}
