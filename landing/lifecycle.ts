import {getPayload} from 'payload'
import config from '@payload-config'
import {landingSlug} from './site'
import {readOffering,offeringOptions} from '../offering/store'
import {resolveCourseOffering,paymentScheduleClosed} from '../offering/domain'
/** Explicit reconciliation selects commerce. Unmigrated legacy behavior is retained. */
export async function legacyOffering() {
 const payload=await getPayload({config}),course=await readOffering(payload.db.pool,landingSlug)
 return (course?.waitlistPolicy||course?.conversion||course?.commerce?.reconciled)?resolveCourseOffering(course,new Date(),offeringOptions()):null
}
export async function legacyCheckoutIsActive() {
 const payload=await getPayload({config}),course=await readOffering(payload.db.pool,landingSlug)
 if(!course || paymentScheduleClosed(course))return false
 if(course?.waitlistPolicy||course?.conversion||course?.commerce?.reconciled)return resolveCourseOffering(course,new Date(),offeringOptions()).state==='open'
 return !course||(!course.archivedAt&&course.registrationPaused!==true)
}
