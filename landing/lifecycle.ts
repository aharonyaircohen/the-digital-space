import {getPayload} from 'payload'
import config from '@payload-config'
import {landingSlug} from './site'

/** Fresh server read for every checkout boundary, independent of learner state. */
export async function legacyCheckoutIsActive() {
  const payload = await getPayload({config})
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, limit: 1,
    where: {and: [{slug: {equals: landingSlug}}, {archivedAt: {exists: false}}, {registrationPaused: {not_equals: true}} ]}, select: {slug: true}})
  return Boolean(result.docs[0])
}
