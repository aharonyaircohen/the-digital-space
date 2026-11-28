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
