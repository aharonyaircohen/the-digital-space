import {activationReady} from './policy.ts'
import type {OfferingCourse} from '../offering/domain.ts'
export function registrationOverride(course: OfferingCourse): 'waitlist'|'open'|'closed'|null {
  if (!course.waitlistPolicy) return null
  if (!activationReady() || process.env.OFFERING_CHECKOUT_CLOSED==='true' || course.archivedAt || course.registrationPaused || !course.landing?.enabled || !course.landing.published) return 'closed'
  return course.waitlistPolicy.mode
}
