import {masaSlug, masaCopy} from './masa-copy.ts'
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
/** Form requirements may be shared without inheriting water-only navigation or copy. */
export function waitlistFormProfile(slug:string) {
  if (slug === masaSlug) return {name:masaCopy.name, email:masaCopy.email, cta:masaCopy.cta, price:'', invalid:copy['waitlist.invalid']}
  return waterWaitlistProfile(slug)
}
export function validateCourseSubmission(slug: string, input: Submission) {
  if (!waitlistCourseAllowed(slug)) throw new WaitlistError(404, 'course_unavailable')
  if ([waterWaitlistSlug, masaSlug].includes(slug) && (!input.email || input.phone)) throw new WaitlistError(422, 'invalid_input')
  return input
}
export function parseCourseSubmission(slug: string, raw: unknown) {
  // Reject even an empty forged phone field; the scoped form never sends it.
  if ([waterWaitlistSlug, masaSlug].includes(slug) && raw && typeof raw === 'object' && Object.hasOwn(raw, 'phone')) throw new WaitlistError(422, 'invalid_input')
  return validateCourseSubmission(slug, submissionSchema.parse(raw))
}
