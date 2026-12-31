import {isPaidCoupon} from '../landing/paid-coupon.ts'
import {masaJourneyEnabled} from '../journey/policy.ts'
import {createGrowMakeIntent,type MakeCallOptions} from '../offering/grow-make.ts'
import {digest} from '../offering/store.ts'
import {paymentScheduleClosed} from '../offering/domain.ts'
import {snapshotDigest} from './templates.ts'
import type {Connection,Pool} from '../database/transaction.ts'
import type {ConsentFields} from '../landing/consent-parse.ts'
import {redeemFullDiscountCoupon} from '../landing/redeem.ts'
import {readOffering} from '../offering/store.ts'
import {transaction,lockOffering} from './store.ts'
import {authorize,verifiedLearner,claimCheckoutOnConnection} from './checkout.ts'
import {fail} from './policy.ts'
import {createCheckoutIntentOnConnection} from '../offering/store.ts'
/** Server session only; no identity or invitation proof is accepted from a form. */
export async function publicConversionAccess(db:Connection,courseId:number,user:unknown) {
 const o=await lockOffering(db,courseId),learner=await verifiedLearner(db,user)
 await authorize(db,o,learner,undefined,undefined,masaJourneyEnabled()&&o.course_id===(await db.query("SELECT id FROM courses WHERE slug='masa-banishima'")).rows[0]?.id)
 return learner
}
export async function conversionConsent(pool:Pool,user:unknown,input:{slug:string;fields:ConsentFields;revision:string;screeningPass?:string;requestId:string;headers:Headers},options:MakeCallOptions={}) {
 if(masaJourneyEnabled() && input.slug==='masa-banishima' && (!input.fields.scholarshipCode || await isPaidCoupon(pool,input.slug,input.fields.scholarshipCode))){
  const learner=await transaction(pool,db=>verifiedLearner(db,user))
  if(learner.email!==input.fields.email)return fail('identity_mismatch',403)
  const result=await createGrowMakeIntent(pool,{...input,ip:'conversion-learner:'+learner.id,learnerId:learner.id,idempotencyKey:digest(input.slug+':'+learner.id+':'+input.requestId),conversion:{user,requestId:input.requestId}},options)
  if(!result.ok)return fail(result.reason)
  return {url:result.url}
 }
 return transaction(pool,async db=>{
  const course=await readOffering(db,input.slug)
  if(!course?.conversion || paymentScheduleClosed(course))return fail()
  const verified=await verifiedLearner(db,user)
  const {rows:[prior]}=await db.query('SELECT c.* FROM conversion_checkouts c JOIN registration_offerings o ON o.id=c.offering_id WHERE c.request_id=$1 AND o.course_id=$2',[input.requestId,course.id])
  if(prior?.status==='settled'){
   if(prior.learner_id!==verified.id||prior.payload_digest!==snapshotDigest({fields:input.fields,revision:input.revision}))return fail('request_replay_conflict')
   const {rows:[proof]}=await db.query('SELECT n.id FROM enrollments n JOIN payments p ON p.id=$2 WHERE n.id=$1 AND n.user_id=$3 AND n.course_id=$4 AND n.revoked_at IS NULL AND n.conversion_checkout_id=$5 AND p.conversion_checkout_id=$5',[prior.enrollment_id,prior.payment_id,verified.id,course.id,prior.id])
   if(!proof)return fail('settlement_evidence_required')
   return {url:'/courses/'+encodeURIComponent(input.slug)+'/welcome'}
  }
  const learner=await publicConversionAccess(db,course.id,user)
  if(input.fields.email!==learner.email)fail('identity_mismatch',403)
  const checkout=await claimCheckoutOnConnection(db,course.id,user,{requestId:input.requestId,payload:{fields:input.fields,revision:input.revision}},undefined,masaJourneyEnabled()&&input.slug==='masa-banishima')
  if(input.fields.scholarshipCode){
   const result=await redeemFullDiscountCoupon({...input.fields,scholarshipCode:input.fields.scholarshipCode},input.headers,pool,undefined,undefined,{slug:input.slug,revision:input.revision,screeningPass:input.screeningPass,connection:db,conversion:{checkoutId:checkout.id,learnerId:learner.id,offeringId:checkout.offering_id}})
   if(!result.ok||result.already)return fail('coupon_unavailable')
   return {url:result.welcomeUrl}
  }
  const result=await createCheckoutIntentOnConnection(db,{slug:input.slug,fields:input.fields,revision:input.revision,ip:'conversion',screeningPass:input.screeningPass},checkout.id)
  if(!result.ok)return fail(result.reason)
  return {url:result.url}
 })
}
