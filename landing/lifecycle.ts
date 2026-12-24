import {getPayload} from 'payload'
import config from '@payload-config'
import {landingSlug,isRegistrationOpen} from './site'
import {readOffering,offeringOptions} from '../offering/store'
import {resolveCourseOffering} from '../offering/domain'
/** Explicit reconciliation selects commerce. Unmigrated legacy behavior is retained. */
export async function legacyOffering() {
 const payload=await getPayload({config}),course=await readOffering(payload.db.pool,landingSlug)
 return course?.commerce?.reconciled?resolveCourseOffering(course,new Date(),offeringOptions()):null
}
export async function legacyRegistrationOpen() {
 const offering=await legacyOffering()
 return offering?offering.state==='open':isRegistrationOpen()
}
export async function legacyCheckoutIsActive() {
 const payload=await getPayload({config}),course=await readOffering(payload.db.pool,landingSlug)
 if(course?.commerce?.reconciled)return resolveCourseOffering(course,new Date(),offeringOptions()).state==='open'
 return !course||(!course.archivedAt&&course.registrationPaused!==true)
}
