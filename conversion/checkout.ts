import {simulationLearner,type SimulationContext} from '../simulation/policy.ts'
import type {Connection,Pool} from '../database/transaction.ts'
import {snapshotDigest} from './templates.ts'
import {transaction,lockOffering,dbNow,journal,courseReadiness} from './store.ts'
import {assertUnlimited,eligibleStatus,fail,priorityActive,type Registration} from './policy.ts'
import {normalizeEmail} from '../waitlist/normalize.ts'
export type VerifiedLearner={id:number;email:string}
/** Only a server-authenticated Google learner session represents verified email.
 * google-store creates this strategy through resolveLearnerIdentity, never from form fields. */
export async function verifiedLearner(db:Pick<Pool,'query'>,user:unknown,simulation?:SimulationContext):Promise<VerifiedLearner> {
 if(simulation){const learner=await simulationLearner(db,user);if(learner.id!==simulation.learnerId)fail('identity_mismatch',403);return learner}
 const u=user as {id?:number;role?:string;disabled?:boolean;_strategy?:string}|null
 if(!u||u.role!=='learner'||u.disabled||u._strategy!=='google-learner-session'||!Number.isSafeInteger(u.id))fail('unavailable',403)
 const {rows:[row]}=await db.query("SELECT id,email FROM users WHERE id=$1 AND role='learner' AND disabled=false AND google_subject IS NOT NULL",[u!.id])
 if(!row)fail('unavailable',403)
 return {id:row.id,email:normalizeEmail(row.email)!}
}
export async function authorize(db:Connection,o:Registration,learner:VerifiedLearner,invitationId?:number,simulation?:SimulationContext,personalLinks=false) {
 assertUnlimited(o)
 if(process.env.OFFERING_CHECKOUT_CLOSED==='true')fail()
 await courseReadiness(db,o.course_id,simulation,personalLinks)
 const now=await dbNow(db)
 if(o.state==='public_open'&&!invitationId)return null
 if(!priorityActive(o,now))fail()
 const {rows}=await db.query(`SELECT i.*,e.email_normalized,e.status AS entry_status,e.converted_at,e.unsubscribed_at FROM waitlist_invitations i JOIN course_waitlist_entries e ON e.id=i.entry_id
  WHERE i.offering_id=$1 AND i.opening_revision=$2 AND e.email_normalized=$3 AND e.course_id=$4 ${invitationId?'AND i.id=$5':''} FOR UPDATE OF i`,[o.id,o.opening_revision,learner.email,o.course_id,...(invitationId?[invitationId]:[])])
 if(rows.length!==1)fail()
 const i=rows[0]
 if(!['active','redeeming'].includes(i.status)||!eligibleStatus(i.entry_status)||i.converted_at||i.unsubscribed_at||!i.expires_at||+now>=+new Date(i.expires_at)||+new Date(i.expires_at)!==+new Date(o.expires_at!))fail()
 if(i.learner_id&&i.learner_id!==learner.id)fail()
 return i
}
export async function claimCheckout(pool:Pool,courseId:number,user:unknown,input:{requestId:string;payload:unknown}) {
 return transaction(pool,db=>claimCheckoutOnConnection(db,courseId,user,input))
}
export async function claimCheckoutOnConnection(db:Connection,courseId:number,user:unknown,input:{requestId:string;payload:unknown},simulation?:SimulationContext,personalLinks=false) {
  const o=await lockOffering(db,courseId),learner=await verifiedLearner(db,user,simulation),digest=snapshotDigest(input.payload)
  // Request IDs serialize across offerings, then uniqueness remains the final database guard.
  await db.query('SELECT pg_advisory_xact_lock(734851,hashtext($1))',[input.requestId])
  const {rows:[prior]}=await db.query('SELECT * FROM conversion_checkouts WHERE request_id=$1',[input.requestId])
  if(prior) {
   if(prior.learner_id!==learner.id||prior.payload_digest!==digest||prior.offering_id!==o.id)fail('request_replay_conflict')
   if(prior.status==='settled'){
    const {rows:[proof]}=await db.query('SELECT id FROM enrollments WHERE id=$1 AND user_id=$2 AND course_id=$3 AND conversion_checkout_id=$4 AND revoked_at IS NULL',[prior.enrollment_id,learner.id,courseId,prior.id])
    if(!proof)fail('settlement_evidence_required')
    return prior
   }
   await authorize(db,o,learner,prior.invitation_id??undefined,simulation,personalLinks)
   return prior
  }
  const i=await authorize(db,o,learner,undefined,simulation,personalLinks)
  if(i) {
   const {rows:[live]}=await db.query("SELECT * FROM conversion_checkouts WHERE invitation_id=$1 AND status IN ('pending','settled','exception') FOR UPDATE",[i.id])
   if(live) {
    if(live.learner_id!==learner.id||live.payload_digest!==digest||live.status!=='pending')fail('checkout_unavailable')
    return live
   }
  }
  const {rows:[enrollment]}=await db.query('SELECT id FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[learner.id,courseId])
  if(enrollment)fail('already_enrolled')
  const {rows:[checkout]}=await db.query('INSERT INTO conversion_checkouts(offering_id,opening_revision,invitation_id,learner_id,request_id,payload_digest) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[o.id,o.opening_revision,i?.id??null,learner.id,input.requestId,digest])
  if(i)await db.query("UPDATE waitlist_invitations SET status='redeeming',learner_id=$2,updated_at=now() WHERE id=$1",[i.id,learner.id])
  await journal(db,o.id,'checkout_claim','learner:'+learner.id,{checkoutId:checkout.id,invitationId:i?.id??null,requestId:input.requestId,payloadDigest:digest})
  return checkout
}
/** Called by provider/enrollment adapters in their own settlement transaction. No redirect evidence. */
export async function revalidateCheckout(db:Connection,id:string,learnerId?:number,simulation?:SimulationContext,personalLinks=false) {
 const {rows:[ref]}=await db.query('SELECT offering_id FROM conversion_checkouts WHERE id=$1',[id])
 if(!ref)fail()
 const {rows:[o]}=await db.query<Registration>('SELECT * FROM registration_offerings WHERE id=$1 FOR UPDATE',[ref.offering_id])
 const {rows:[c]}=await db.query('SELECT * FROM conversion_checkouts WHERE id=$1',[id])
 if(!o||!c||learnerId&&c.learner_id!==learnerId||c.opening_revision!==o.opening_revision||c.status!=='pending')fail()
 const {rows:[u]}=await db.query("SELECT id,email FROM users WHERE id=$1 AND role='learner' AND disabled=false "+(simulation&&process.env.APP_ENV==='local'?'':' AND google_subject IS NOT NULL'),[c.learner_id])
 if(!u)fail()
 await authorize(db,o,{id:u.id,email:normalizeEmail(u.email)!},c.invitation_id??undefined,simulation,personalLinks)
 await db.query('SELECT id FROM conversion_checkouts WHERE id=$1 FOR UPDATE',[id])
 return {checkout:c,offering:o}
}
export async function settleCheckout(db:Connection,id:string,evidence:{paymentId:number;enrollmentId:number;providerReference:string},simulation?:SimulationContext,personalLinks=false) {
 // Callers must already have authenticated and verified the provider receipt.
 const {rows:[prior]}=await db.query('SELECT * FROM conversion_checkouts WHERE id=$1',[id])
 if(prior?.status==='settled') {
  if(prior.payment_id!==evidence.paymentId||prior.enrollment_id!==evidence.enrollmentId||prior.provider_reference!==evidence.providerReference)fail('settlement_replay_conflict')
  return {enrollmentId:prior.enrollment_id}
 }
 const {checkout:c,offering:o}=await revalidateCheckout(db,id,undefined,simulation,personalLinks)
 const {rows:[proof]}=await db.query(`SELECT n.id FROM enrollments n JOIN payments p ON p.id=$1 WHERE n.id=$2 AND n.user_id=$3 AND n.course_id=$4 AND n.revoked_at IS NULL AND p.course_id=$4 AND p.login_email=(SELECT email FROM users WHERE id=$3) AND p.outcome IN ('enrolled','already_enrolled') AND p.verification_version='intent-v1' AND p.conversion_checkout_id=$5 AND n.conversion_checkout_id=$5 AND n.conversion_offering_id=$6`,[evidence.paymentId,evidence.enrollmentId,c.learner_id,o.course_id,id,o.id])
 if(!proof||!evidence.providerReference.trim())fail('settlement_evidence_required')
 if(evidence.providerReference.startsWith('coupon:')){const {rows:[coupon]}=await db.query('SELECT id FROM coupon_redemptions WHERE payment_id=$1 AND user_id=$2 AND course_id=$3',[evidence.paymentId,c.learner_id,o.course_id]);if(!coupon)fail('coupon_evidence_required')}
 await db.query("UPDATE conversion_checkouts SET status='settled',payment_id=$2,enrollment_id=$3,provider_reference=$4,updated_at=now() WHERE id=$1",[id,evidence.paymentId,evidence.enrollmentId,evidence.providerReference])
 if(c.invitation_id) {
  await db.query("UPDATE waitlist_invitations SET status='redeemed',updated_at=now() WHERE id=$1",[c.invitation_id])
  const {rows:[e]}=await db.query('SELECT e.* FROM course_waitlist_entries e JOIN waitlist_invitations i ON i.entry_id=e.id WHERE i.id=$1 FOR UPDATE OF e',[c.invitation_id])
  await settleWaitlistEntry(db,e.id,e.status,evidence.enrollmentId)
 }
 await journal(db,o.id,'checkout_settled','verified_provider',{checkoutId:id,...evidence})
 return {enrollmentId:evidence.enrollmentId}
}
/** Existing providers have no proven correlation adapter. Opt-in receipts must never grandfather. */
export async function conversionReceiptGate(db:Pick<Pool,'query'>,courseId:number) {
 const {rows}=await db.query('SELECT id FROM registration_offerings WHERE course_id=$1',[courseId])
 return rows.length?{reason:'missing_reference',version:'conversion-v1',priceMinor:undefined,historyId:undefined,intentId:undefined}:null
}
export async function reconcileCheckout(pool:Pool,courseId:number,actor:number,input:{checkoutId:string;provenCannotSettle:boolean;evidenceReference:string}) {
 return transaction(pool,async db=>{
  const o=await lockOffering(db,courseId)
  const {rows:[ref]}=await db.query('SELECT * FROM conversion_checkouts WHERE id=$1 AND offering_id=$2',[input.checkoutId,o.id])
  if(!ref)fail()
  if(ref.invitation_id)await db.query('SELECT id FROM waitlist_invitations WHERE id=$1 FOR UPDATE',[ref.invitation_id])
  const {rows:[c]}=await db.query('SELECT * FROM conversion_checkouts WHERE id=$1 FOR UPDATE',[input.checkoutId])
  if(c.status!=='pending'||input.provenCannotSettle!==true||!input.evidenceReference.trim())fail('provider_reconciliation_required')
  await db.query("UPDATE conversion_checkouts SET status='failed',updated_at=now() WHERE id=$1",[c.id])
  if(c.invitation_id)await db.query("UPDATE waitlist_invitations SET status=$2,learner_id=NULL,updated_at=now() WHERE id=$1",[c.invitation_id,priorityActive(o,await dbNow(db))&&c.opening_revision===o.opening_revision?'active':'expired'])
  await journal(db,o.id,'checkout_reconciled',String(actor),{checkoutId:c.id,evidenceReference:input.evidenceReference,outcome:'proven_cannot_settle'})
 })
}
/** Caller must verify enrollment and own/lock the eligible entry in its transaction. */
export async function settleWaitlistEntry(db:Connection,entryId:number,status:string,enrollmentId:number) {
 await db.query("UPDATE course_waitlist_entries SET status='converted',converted_at=coalesce(converted_at,now()),status_changed_at=now(),revision=revision+1,updated_at=now() WHERE id=$1",[entryId])
 await db.query("INSERT INTO course_waitlist_status_events(entry_id,from_status,to_status,reason,service_actor,enrollment_id,occurred_at) VALUES($1,$2,'converted','verified_enrollment','conversion_settlement',$3,now())",[entryId,status,enrollmentId])
}
