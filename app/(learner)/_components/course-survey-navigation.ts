import type { Stage } from '../../../surveys/domain'

export const SURVEY_COMPARISON_ID = 'survey-comparison'
export const SURVEY_COMPARISON_HASH = `#${SURVEY_COMPARISON_ID}`

export type SurveyRouter = {push: (href: string) => void; refresh: () => void}

// The comparison is a server-rendered sibling that only mounts after the
// closing submission, so refresh the route as well as adding the hash.
export function continueAfterClosingSurvey(router: SurveyRouter, courseId: number) {
  router.push(`/learn/${courseId}${SURVEY_COMPARISON_HASH}`)
  router.refresh()
}

// Shared by the no-thanks submit path and the thank-you screen's המשך button.
export function continueSurvey(router: SurveyRouter, stage: Stage, courseId: number) {
  if (stage === 'after') continueAfterClosingSurvey(router, courseId)
  else router.refresh()
}

type ComparisonSection = {scrollIntoView: (options?: ScrollIntoViewOptions) => void; focus: (options?: FocusOptions) => void}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

// matchMedia is missing in SSR/Node and may throw in some embedders; fall back
// to the existing smooth scroll instead of breaking the focus effect.
export function surveyComparisonScrollBehavior(): ScrollBehavior {
  try {
    if (typeof globalThis.matchMedia === 'function') {
      return globalThis.matchMedia(REDUCED_MOTION_QUERY).matches ? 'auto' : 'smooth'
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia(REDUCED_MOTION_QUERY).matches ? 'auto' : 'smooth'
    }
  } catch {
    // Unavailable or throwing matchMedia keeps the original behavior.
  }
  return 'smooth'
}

// Called by the client effect on the comparison section, once it is mounted.
export function focusSurveyComparisonIfRequested(hash: string, section: ComparisonSection | null) {
  if (hash !== SURVEY_COMPARISON_HASH || !section) return false
  section.scrollIntoView({block: 'start', behavior: surveyComparisonScrollBehavior()})
  section.focus({preventScroll: true})
  return true
}
