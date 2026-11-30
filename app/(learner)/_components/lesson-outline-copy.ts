export const lessonOutlineHeading = 'סדר השיעורים'
export const noLessonsCopy = 'עדיין לא נוספו שיעורים לקורס.'

export function isLessonComplete(completedLessonIds: readonly number[], lessonId: number) {
  return completedLessonIds.includes(lessonId)
}
