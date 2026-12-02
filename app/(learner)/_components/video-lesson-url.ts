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

/** Stable YouTube thumbnail URL, no API key and no page scraping. */
export function youtubeThumbnailUrl(videoId: string): string | null {
  return /^[A-Za-z0-9_-]{11}$/.test(videoId) ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null
}

/** Normalize a location hash into a fragment suffix, or '' when absent/empty. */
function formatHashFragment(hash: string): string {
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  return fragment ? `#${fragment}` : ''
}

/** Build the full course URL with lesson query, preserving an optional hash. */
export function buildLessonUrl(courseId: number, lessonId: number, hash = ''): string {
  return `/learn/${courseId}${formatLessonQuery(lessonId)}${formatHashFragment(hash)}`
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
 * Resolve selection from the committed URL, then a valid restored lesson, then
 * the first available recording. Unknown URL IDs stay unresolved; the course
 * page validates explicit lesson params and returns 404 for invalid IDs.
 */
export function resolveSelectedLesson<T extends { id: number }>(
  urlLesson: number | null,
  restoredLesson: number | null,
  available: T[]
): T | undefined {
  const lessonId = resolveInitialLesson(urlLesson, restoredLesson, available.map(({ id }) => id))
  return lessonId === undefined ? available[0] : available.find(({ id }) => id === lessonId)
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