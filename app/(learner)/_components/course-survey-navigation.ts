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

// Called by the client effect on the comparison section, once it is mounted.
export function focusSurveyComparisonIfRequested(hash: string, section: ComparisonSection | null) {
  if (hash !== SURVEY_COMPARISON_HASH || !section) return false
  section.scrollIntoView({block: 'start', behavior: 'smooth'})
  section.focus({preventScroll: true})
  return true
}
