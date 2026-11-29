'use client'

import { useEffect } from 'react'
import { focusSurveyComparisonIfRequested, SURVEY_COMPARISON_ID } from './course-survey-navigation'

// The section only mounts after the closing submission refreshes the route,
// so its mount effect is the first point where scrolling/focusing can work.
export function SurveyComparisonFocus() {
  useEffect(() => {
    focusSurveyComparisonIfRequested(window.location.hash, document.getElementById(SURVEY_COMPARISON_ID))
  }, [])
  return null
}
