import {getPayload} from 'payload'
import config from '@payload-config'
import {readOffering, approvedPolicy, offeringOptions} from './store'
import {resolveCourseOffering} from './domain'
import {waitlistCourseAllowed} from '../waitlist/course-profile'
export async function publicOffering(slug:string) {
 if (!waitlistCourseAllowed(slug)) return null
 const payload=await getPayload({config}),course=await readOffering(payload.db.pool,slug)
 if (!course||course.archivedAt||!course.landing.enabled||!course.landing.published) return null
 const offering=resolveCourseOffering(course,new Date(),offeringOptions())
 const consent=course.landing.consentRevision?await approvedPolicy(payload.db.pool,course.landing.consentRevision,'consent'):null
 const ids=[course.landing.heroId,course.landing.shareImageId].filter((v):v is number=>typeof v==='number')
 const assets=ids.length?await payload.find({collection:'site-article-media',overrideAccess:false,depth:0,limit:2,where:{id:{in:ids}}}):{docs:[]}
 const asset=(id?:number)=>assets.docs.find(m=>m.id===id&&m.mimeType?.startsWith('image/'))?.url||undefined
 return {payload,course,offering,consent,heroUrl:asset(course.landing.heroId),shareImageUrl:asset(course.landing.shareImageId)}
}
