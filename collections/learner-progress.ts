type Enrollment = Readonly<{ id: number; userId: number; courseId: number; active: boolean }>
type Lesson = Readonly<{ id: number; courseId: number; position: number; available: boolean }>
export type Completion = Readonly<{ enrollmentId: number; userId: number; courseId: number; lessonId: number }>

function scope(enrollment: Enrollment, lessons: readonly Lesson[]) {
  return [...new Map(lessons.filter(lesson => lesson.courseId === enrollment.courseId && lesson.available)
    .map(lesson => [lesson.id, lesson])).values()].sort((a,b) => a.position - b.position || a.id - b.id)
}
function owns(row: Completion, enrollment: Enrollment) {
  return row.enrollmentId === enrollment.id && row.userId === enrollment.userId && row.courseId === enrollment.courseId
}

/** Inputs come from a session-checked server. A null result is not authorisation. */
export function readProgress(enrollment: Enrollment, lessons: readonly Lesson[], completions: readonly Completion[]) {
  if (!enrollment.active) return null
  const ordered = scope(enrollment, lessons)
  const completed = new Set(completions.filter(row => owns(row, enrollment)).map(row => row.lessonId))
  const done = ordered.filter(lesson => completed.has(lesson.id)).map(lesson => lesson.id)
  const total = ordered.length
  const next = ordered.find(lesson => !completed.has(lesson.id))
  return {
    done, total, percent: total ? Math.floor(done.length * 100 / total) : null,
    target: next ? {kind: 'lesson' as const, id: next.id} : total ? {kind: 'course' as const} : null,
  }
}

/** Compute an idempotent explicit change. Server storage must also enforce uniqueness and ACL. */
export function changeProgress(
  enrollment: Enrollment, lessons: readonly Lesson[], completions: readonly Completion[],
  lessonId: number, command: unknown,
) {
  if (!enrollment.active || (command !== 'mark' && command !== 'unmark') ||
      !scope(enrollment, lessons).some(lesson => lesson.id === lessonId)) return null
  const row = { enrollmentId: enrollment.id, userId: enrollment.userId, courseId: enrollment.courseId, lessonId }
  const isMatch = (existing: Completion) => owns(existing, enrollment) && existing.lessonId === lessonId
  return command === 'mark'
    ? completions.some(isMatch) ? completions : [...completions, row]
    : completions.filter(existing => !isMatch(existing))
}
