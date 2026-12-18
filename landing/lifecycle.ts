import {getPayload} from 'payload'
import config from '@payload-config'
import {landingSlug} from './site'

/** Fresh archive/pause guard, independent of learner release. Missing legacy
 * configuration retains the existing marketing/form behavior; the consent
 * service separately requires a real configured course and server-owned URL. */
export async function legacyCheckoutIsActive() {
  const payload = await getPayload({config})
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, limit: 1,
    where: {slug: {equals: landingSlug}}, select: {archivedAt: true, registrationPaused: true}})
  const course = result.docs[0]
  return !course || (!course.archivedAt && course.registrationPaused !== true)
}
