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

export function normalizePositionSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_POSITION_SECONDS
    ? value : null
}

export function resumeSeconds(saved: unknown, duration?: unknown): number {
  const position = normalizePositionSeconds(saved)
  if (position === null || position <= 0) return 0
  // Starting inside the final five seconds would end (and auto-next) immediately.
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && position >= duration - 5) return 0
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
