// Shared hold rules for course emails. Pure: no database, provider, config or
// rendered copy, so the worker, the read-only preview and the admin overview all
// make the same decision from the same predicate.

export const closingSurveyKey = 'closing-survey'
const dailyKey = /^day-[1-9]\d*$/

/** A day-N email key: day-1..day-N with no leading zero and no suffix. */
export function isDailyEmailKey(key: unknown): boolean {
  return dailyKey.test(String(key ?? ''))
}

/**
 * A day-N email is held until a recording lesson is linked. `requiresLessonId`
 * is the template's `requires_lesson_id` (null/undefined means no link).
 */
export function missingRecordingLink(template: {key: unknown; requiresLessonId?: number | null}): boolean {
  return isDailyEmailKey(template.key) && template.requiresLessonId == null
}

/**
 * The closing-survey email is held unless the owning course's closing survey is
 * explicitly active. Unknown, null or false state fails closed; other keys are
 * never held by this rule.
 */
export function closingSurveyHeld(template: {key: unknown}, surveyClosingEnabled: boolean | null | undefined): boolean {
  return String(template.key ?? '') === closingSurveyKey && surveyClosingEnabled !== true
}
