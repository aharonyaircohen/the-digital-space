/**
 * Pure helpers for video lesson URL handling.
 * No React, no browser APIs — safe for unit testing with synthetic data.
 */

/** Minimal interface for search params objects (plain object or URLSearchParams). */
export interface SearchParamsLike {
  get(name: string): string | null
  has(name: string): boolean
}

/** Parse a lesson ID from a search params object. Returns null if missing or invalid. */
export function parseLessonFromSearch(search: SearchParamsLike): number | null {
  if (!search.has('lesson')) return null
  const value = search.get('lesson')
  if (value === null) return null
  // Must be a positive integer without leading zeros (except "0" which we reject)
  if (!/^[1-9]\d{0,14}$/.test(value)) return null
  return Number(value)
}

/** Format a lesson ID into a query string `?lesson=<id>`. */
export function formatLessonQuery(lessonId: number): string {
  return `?lesson=${lessonId}`
}

/** Build the full course URL with lesson query. */
export function buildLessonUrl(courseId: number, lessonId: number): string {
  return `/learn/${courseId}${formatLessonQuery(lessonId)}`
}

/**
 * Determine the initial lesson ID for a course page visit.
 * Priority: explicit URL param > localStorage fallback > undefined (first available).
 */
export function resolveInitialLesson(
  explicitLesson: number | null,
  storedLesson: number | null,
  availableLessonIds: number[]
): number | undefined {
  if (explicitLesson !== null) return explicitLesson
  if (storedLesson !== null && availableLessonIds.includes(storedLesson)) return storedLesson
  return undefined
}

/**
 * Check if a lesson ID is valid for the given course.
 * Returns true if the lesson exists in the available lessons.
 */
export function isValidLesson(lessonId: number, availableLessonIds: number[]): boolean {
  return availableLessonIds.includes(lessonId)
}

/**
 * History action type for testing.
 * - 'push': normal navigation (user clicked a different lesson)
 * - 'replace': initial hydration without ?lesson= (bookmarkable, no history entry)
 * - 'none': no URL change needed (already on the right lesson, or "צפייה בשיעור" activation)
 */
export type HistoryAction = 'push' | 'replace' | 'none'

/**
 * Decide what history action to take when the selected lesson changes.
 * - If the URL already has the correct lesson: 'none'
 * - If there's no lesson in URL (first visit): 'replace'
 * - Otherwise (different lesson in URL): 'push'
 */
export function decideHistoryAction(
  currentUrlLesson: number | null,
  newLessonId: number,
  hasUrlLessonParam: boolean
): HistoryAction {
  if (currentUrlLesson === newLessonId) return 'none'
  if (!hasUrlLessonParam) return 'replace'
  return 'push'
}

/**
 * Compute the 1-based index of the selected lesson within available lessons.
 * Returns 0 if selected is undefined (no playable recordings).
 * Pure function for testing — no React, no browser APIs.
 */
export function computeSelectedIndex(
  available: { id: number }[],
  selected: { id: number } | undefined
): number {
  if (!selected) return 0
  return available.findIndex(({ id }) => id === selected.id) + 1
}

/**
 * Get the next lesson after the selected one, or undefined if none.
 * Pure function for testing — no React, no browser APIs.
 * Generic to preserve the full lesson type (title, videoId, etc.).
 */
export function getNextLesson<T extends { id: number }>(
  available: T[],
  selected: { id: number } | undefined
): T | undefined {
  const index = computeSelectedIndex(available, selected)
  if (index === 0) return undefined
  return available[index]
}

/**
 * Determine whether the URL-sync effect should apply a lesson from the URL.
 * Returns true when:
 *   - urlLesson is a number and there is no pending navigation, OR
 *   - urlLesson matches the pending target (navigation landed), OR
 *   - isHistoryTraversal is true and urlLesson is a number (authoritative Back/Forward).
 * Returns false when urlLesson is null (no lesson in URL).
 * Pure function for testing — no React, no browser APIs.
 */
export function shouldApplyUrlLesson(
  urlLesson: number | null,
  pendingTarget: number | null,
  isHistoryTraversal = false
): boolean {
  if (urlLesson === null) return false
  if (isHistoryTraversal) return true // Back/Forward is authoritative
  if (pendingTarget === null) return true // No pending navigation — initial load or prior sync
  return urlLesson === pendingTarget // Navigation landed; allow sync
}

/**
 * Determine whether an auto-next advancement should proceed.
 * Returns true only when the currently selected lesson is the one that started the countdown.
 * Pure function for testing — no React, no browser APIs.
 */
export function shouldAdvanceAutoNext(
  selected: { id: number } | undefined,
  autoNextStartingLessonId: number | null
): boolean {
  if (!selected) return false
  if (autoNextStartingLessonId === null) return false
  return selected.id === autoNextStartingLessonId
}