import {chronicDehydrationOpenEnabled} from '../courses/chronic-dehydration-policy.ts'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'
import {WaitlistError} from './policy.ts'
import {submissionSchema, type Submission} from './schema.ts'
export const waterWaitlistSlug = 'mayim-marvim'
export function waitlistCourseAllowed(slug: string) {
  return slug !== waterWaitlistSlug || chronicDehydrationOpenEnabled()
}
export function waterWaitlistProfile(slug: string) {
  return slug === waterWaitlistSlug && chronicDehydrationOpenEnabled() ? {
    name: copy['waitlist.name'], email: copy['waitlist.email'], cta: copy['waitlist.cta'],
    price: copy['waitlist.price'], invalid: copy['waitlist.invalid'],
  } : undefined
}
export function validateCourseSubmission(slug: string, input: Submission) {
  if (!waitlistCourseAllowed(slug)) throw new WaitlistError(404, 'course_unavailable')
  if (slug === waterWaitlistSlug && (!input.email || input.phone)) throw new WaitlistError(422, 'invalid_input')
  return input
}
export function parseCourseSubmission(slug: string, raw: unknown) {
  // Reject even an empty forged phone field; the scoped form never sends it.
  if (slug === waterWaitlistSlug && raw && typeof raw === 'object' && Object.hasOwn(raw, 'phone')) throw new WaitlistError(422, 'invalid_input')
  return validateCourseSubmission(slug, submissionSchema.parse(raw))
}
