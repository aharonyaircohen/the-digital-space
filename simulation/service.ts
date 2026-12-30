import {randomUUID} from 'node:crypto'
import {inTransaction,type Pool,type Connection} from '../database/transaction.ts'
import type {ConsentFields} from '../landing/consent-parse.ts'
import {readOffering,createCheckoutIntentOnConnection,loadIntent} from '../offering/store.ts'
import {claimCheckoutOnConnection,settleCheckout} from '../conversion/checkout.ts'
import {processGrowPayment} from '../grow/intake.ts'
import {growNotification} from '../grow/notification.ts'
import {simulationLearner,simulationOffering} from './policy.ts'
import {requirePaymentSimulation} from './config.ts'
async function command(db:Connection) {
 await db.query("SELECT set_config('conversion.command','authorized',true),set_config('waitlist.command','authorized',true)")
}
export async function startSimulation(pool:Pool,user:unknown,input:{fields:ConsentFields;revision:string;screeningPass?:string;ip:string}) {
 requirePaymentSimulation()
 return inTransaction(pool,async db=>{
  await command(db)
  const learner=await simulationLearner(db,user,true),context={learnerId:learner.id}
  if(input.fields.email!==learner.email)throw new Error('identity_mismatch')
  const course=await readOffering(db,'masa-banishima',true)
  if(!course)throw new Error('course_unavailable')
  simulationOffering(course,context)
  const {rows:[conversion]}=await db.query('SELECT id FROM registration_offerings WHERE course_id=$1',[course.id])
  if(conversion&&process.env.WAITLIST_CONVERSION_ENABLED!=='true')throw new Error('conversion_disabled')
  const checkout=conversion?await claimCheckoutOnConnection(db,course.id,user,{requestId:randomUUID(),payload:{fields:input.fields,revision:input.revision}},context):null
  if(checkout){const prior=await loadIntent(db,checkout.id);if(prior&&prior.status==='created')return {ok:true as const,url:'/payment-simulation/'+prior.id,intentId:prior.id}}
  const result=await createCheckoutIntentOnConnection(db,{slug:'masa-banishima',...input,ip:'simulation:'+learner.id},checkout?.id,context)
  if(!result.ok)throw new Error(result.reason)
  return result
 })
}
export async function simulationPayment(pool:Pool,user:unknown,intentId:string) {
 requirePaymentSimulation()
 if(!/^[a-f0-9-]{36}$/i.test(intentId))throw new Error('intent_unavailable')
 const learner=await simulationLearner(pool,user)
 const {rows:[intent]}=await pool.query(`SELECT i.id,i.status,i.expires_at,p.outcome FROM checkout_intents i
 JOIN courses c ON c.id=i.course_id LEFT JOIN payments p ON p.id=i.payment_id
 WHERE i.id=$1 AND i.login_email=$2 AND c.slug='masa-banishima'`,[intentId,learner.email])
 if(!intent)throw new Error('intent_unavailable')
 return {...intent,expired:+new Date(intent.expires_at)<=Date.now()} as {id:string;status:string;expires_at:Date;outcome:string|null;expired:boolean}
}
export async function finishSimulation(pool:Pool,user:unknown,intentId:string,choice:'success'|'failure') {
 requirePaymentSimulation()
 if(!['success','failure'].includes(choice))throw new Error('invalid_choice')
 await simulationPayment(pool,user,intentId)
 return inTransaction(pool,async db=>{
  await command(db)
  const learner=await simulationLearner(db,user,true),context={learnerId:learner.id,intentId}
  const intent=await loadIntent(db,intentId)
  if(!intent||intent.login_email!==learner.email)throw new Error('intent_unavailable')
  // One terminal outcome per intent; a contradictory replay never changes access.
  const {rows:[prior]}=await db.query("SELECT p.outcome FROM payments p JOIN webhook_inbox i ON i.id=p.inbox_id WHERE i.provider='payment_simulation' AND i.external_event_id=$1",[intentId])
  if(prior)return prior.outcome as string
  if(intent.status!=='created'||+new Date(intent.expires_at)<=Date.now())throw new Error('intent_unavailable')
  const {rows:[consent]}=await db.query('SELECT first_name,last_name,phone FROM course_consents WHERE id=(SELECT consent_id FROM checkout_intents WHERE id=$1)',[intentId])
  if(!consent)throw new Error('consent_required')
  const {receipt}=growNotification({data:{transactionId:'simulation:'+intentId,statusCode:choice==='success'?'2':'0',status:'Simulated payment',
   sum:(Number(intent.price_minor)/100).toFixed(2),paymentLinkProcessId:intent.expected_page_id,payerEmail:learner.email,
   fullName:consent.first_name+' '+consent.last_name,payerPhone:consent.phone,asmachta:'simulation:'+intentId}})
  const payload={courseId:intent.course_id,receivedAt:new Date().toISOString(),grow:receipt}
  const {rows:[inbox]}=await db.query("INSERT INTO webhook_inbox(provider,external_event_id,payload) VALUES('payment_simulation',$1,$2) RETURNING id,payload",[intentId,JSON.stringify(payload)])
  await processGrowPayment(db,inbox,null,undefined,context)
  const {rows:[payment]}=await db.query('SELECT id,outcome,user_id FROM payments WHERE inbox_id=$1',[inbox.id])
  if(!payment)throw new Error('payment_required')
  if(choice==='success'){
   if(!['enrolled','already_enrolled'].includes(payment.outcome)||payment.user_id!==learner.id)throw new Error('simulation_settlement_failed')
   const {rows:[conversion]}=await db.query('SELECT offering_id FROM conversion_checkouts WHERE id=$1',[intentId])
   if(conversion){
    await db.query('UPDATE payments SET conversion_checkout_id=$2 WHERE id=$1',[payment.id,intentId])
    const {rows:[enrollment]}=await db.query('UPDATE enrollments SET conversion_offering_id=$3,conversion_checkout_id=$4 WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL RETURNING id',[learner.id,intent.course_id,conversion.offering_id,intentId])
    if(!enrollment)throw new Error('enrollment_required')
    await settleCheckout(db,intentId,{paymentId:payment.id,enrollmentId:enrollment.id,providerReference:'simulation:'+intentId},context)
   }
  }else{
   await db.query("UPDATE checkout_intents SET status='review',payment_id=$2 WHERE id=$1",[intentId,payment.id])
   const {rows:[conversion]}=await db.query("UPDATE conversion_checkouts SET status='failed',updated_at=now() WHERE id=$1 AND status='pending' RETURNING invitation_id",[intentId])
   if(conversion?.invitation_id)await db.query("UPDATE waitlist_invitations SET status='active',learner_id=NULL,updated_at=now() WHERE id=$1 AND status='redeeming'",[conversion.invitation_id])
  }
  return payment.outcome as string
 })
}
