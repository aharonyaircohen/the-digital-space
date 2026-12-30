import {inTransaction,type Pool,type Connection} from '../database/transaction.ts'
import type {ConsentFields} from '../landing/consent-parse.ts'
import {readOffering,createCheckoutIntentOnConnection,loadIntent,type CheckoutIntent} from '../offering/store.ts'
import {settleWaitlistEntry} from '../conversion/checkout.ts'
import {processGrowPayment} from '../grow/intake.ts'
import {growNotification} from '../grow/notification.ts'
import {growMakeFeatureEnabled} from '../offering/grow-make-config.ts'
import {newGrowMakeNotifySecret,newGrowMakeReference,growMakeHash,normalizeGrowMakeCallback,
  evaluateGrowMakeDecision,toDecisionIntent,GROW_MAKE_CONTRACT_VERSION,type GrowMakeDecisionBinding} from '../offering/provider.ts'
import {simulationLearner,simulationOffering} from './policy.ts'
import {ensureSimulationConsent,simulationEntry,simulationJourney,requireSimulationCheckout,type SimulationJourney} from './prerequisites.ts'
import {requirePaymentSimulation} from './config.ts'
async function command(db:Connection) {
 await db.query("SELECT set_config('simulation.command','authorized',true),set_config('waitlist.command','authorized',true)")
}
/** Synthetic Make binding for simulator intents; no Make credits or provider calls. */
function simulatedTokens(intentId:string) {
 return {process_id:'sim-'+intentId.slice(0,12),process_token:growMakeHash('sim-process:'+intentId),
  payment_link_process_id:'sim-link-'+intentId.slice(0,12),payment_link_process_token:growMakeHash('sim-link:'+intentId)}
}
export async function startSimulation(pool:Pool,user:unknown,input:{fields:ConsentFields;revision:string;screeningPass?:string;ip:string;journey?:SimulationJourney}) {
 requirePaymentSimulation()
 return inTransaction(pool,async db=>{
  await command(db)
  const learner=await simulationLearner(db,user,true),context={learnerId:learner.id}
  if(input.fields.email!==learner.email)throw new Error('identity_mismatch')
  const course=await readOffering(db,'masa-banishima',true)
  if(!course)throw new Error('course_unavailable')
  simulationOffering(course,context)
  const journey=simulationJourney(input.journey??'normal')
  await ensureSimulationConsent(db)
  const entryId=journey==='conversion'?await simulationEntry(db,course.id,learner):null
  const reference=newGrowMakeReference(),notifySecret=newGrowMakeNotifySecret()
  const result=await createCheckoutIntentOnConnection(db,{slug:'masa-banishima',...input,ip:'simulation:'+learner.id},undefined,context,
   growMakeFeatureEnabled()?{reference,notifySecretHash:growMakeHash(notifySecret),environment:'sandbox',idempotencyKey:growMakeHash('simulation:'+reference)}:undefined)
  if(!result.ok)throw new Error(result.reason)
  if(growMakeFeatureEnabled()){
  const tokens=simulatedTokens(result.intentId)
  await db.query(`INSERT INTO grow_make_link_bindings(intent_id,reference,environment,payment_url,process_id,process_token_hash,payment_link_process_id,payment_link_process_token_hash)
   VALUES($1,$2,'sandbox','https://pay.grow.link/payment-simulation',$3,$4,$5,$6)`,[result.intentId,reference,
    tokens.process_id,growMakeHash(tokens.process_token),tokens.payment_link_process_id,growMakeHash(tokens.payment_link_process_token)])
  }
  await db.query(`INSERT INTO payment_simulation_checkouts(id,learner_id,journey,entry_id,invitation_status,expires_at)
   VALUES($1,$2,$3,$4,$5,now()+interval '30 minutes')`,[result.intentId,learner.id,journey,entryId,entryId?'redeeming':'none'])
  return result
 })
}
export async function simulationPayment(pool:Pool,user:unknown,intentId:string) {
 requirePaymentSimulation()
 if(!/^[a-f0-9-]{36}$/i.test(intentId))throw new Error('intent_unavailable')
 const learner=await simulationLearner(pool,user)
 await requireSimulationCheckout(pool,intentId,user)
 const {rows:[intent]}=await pool.query(`SELECT i.id,i.status,i.expires_at,p.outcome FROM checkout_intents i
 JOIN courses c ON c.id=i.course_id LEFT JOIN payments p ON p.id=i.payment_id
 WHERE i.id=$1 AND i.login_email=$2 AND c.slug='masa-banishima'`,[intentId,learner.email])
 if(!intent)throw new Error('intent_unavailable')
 return {...intent,expired:+new Date(intent.expires_at)<=Date.now()} as {id:string;status:string;expires_at:Date;outcome:string|null;expired:boolean}
}

/** Simulated callbacks share the Grow/Make adapter and decision engine, never A/B transport. */
export function simulatedCallbackBody(intent:CheckoutIntent, binding:GrowMakeDecisionBinding,
  consent:{first_name:string;last_name:string;phone:string|null}, choice:'success'|'failure', now:string) {
 return {err:'',status:'1',data:{
  statusCode:choice==='success'?'2':'0',status:'Simulated payment',transactionTypeId:'1',paymentType:'2',
  sum:(Number(intent.price_minor)/100).toFixed(2),firstPaymentSum:'0',periodicalPaymentSum:'0',paymentsNum:'0',allPaymentsNum:'1',
  transactionId:'simulation:'+intent.id,transactionToken:growMakeHash('sim-txn:'+intent.id),
  processId:simulatedTokens(intent.id).process_id,
  processToken:simulatedTokens(intent.id).process_token,
  paymentLinkProcessId:simulatedTokens(intent.id).payment_link_process_id,
  paymentLinkProcessToken:simulatedTokens(intent.id).payment_link_process_token,
  asmachta:'simulation:'+intent.id.slice(0,12),fullName:consent.first_name+' '+consent.last_name,
  payerPhone:consent.phone??'0500000000', payerEmail:intent.login_email,
  customFields:{cField1:intent.grow_make_reference},receivedAt:now,
 }}
}

export async function finishSimulation(pool:Pool,user:unknown,intentId:string,choice:'success'|'failure',options:{approvalFailure?:boolean}={}) {
 requirePaymentSimulation()
 if(!['success','failure'].includes(choice))throw new Error('invalid_choice')
 await simulationPayment(pool,user,intentId)
 return inTransaction(pool,async db=>{
  await command(db)
  const learner=await simulationLearner(db,user,true),context={learnerId:learner.id,intentId}
  const run=await requireSimulationCheckout(db,intentId,user,true)
  const intent=await loadIntent(db,intentId)
  if(!intent||intent.login_email!==learner.email)throw new Error('intent_unavailable')
  // One terminal outcome per intent; a contradictory replay never changes access.
  const {rows:[prior]}=await db.query("SELECT p.id,p.outcome,p.approval_outcome FROM payments p JOIN webhook_inbox i ON i.id=p.inbox_id WHERE i.provider='payment_simulation' AND i.external_event_id=$1",[intentId])
  if(prior){
   if(growMakeFeatureEnabled()&&choice==='success'&&prior.approval_outcome==='failed')await db.query("UPDATE payments SET approval_outcome=$2,approval_attempts=approval_attempts+1 WHERE id=$1 AND provider='simulation' AND approval_outcome='failed'",[prior.id,options.approvalFailure?'failed':'approved'])
   return prior.outcome as string
  }
  if(run.status!=='pending'||+new Date(run.expires_at)<=Date.now())throw new Error('intent_unavailable')
  if(intent.status!=='created'||+new Date(intent.expires_at)<=Date.now())throw new Error('intent_unavailable')
  const {rows:[consent]}=await db.query('SELECT first_name,last_name,phone FROM course_consents WHERE id=(SELECT consent_id FROM checkout_intents WHERE id=$1)',[intentId])
  if(!consent)throw new Error('consent_required')
  const payload=await (async()=>{
  if(!growMakeFeatureEnabled()){
    const {receipt}=growNotification({data:{transactionId:'simulation:'+intentId,statusCode:choice==='success'?'2':'0',status:'Simulated payment',
      sum:(Number(intent.price_minor)/100).toFixed(2),paymentLinkProcessId:intent.expected_page_id,payerEmail:learner.email,
      fullName:consent.first_name+' '+consent.last_name,payerPhone:consent.phone,asmachta:'simulation:'+intentId}})
    return {courseId:intent.course_id,receivedAt:new Date().toISOString(),grow:receipt}
  }
  const {rows:[bindingRow]}=await db.query<GrowMakeDecisionBinding & {payment_url:string;process_token_hash:string;
   payment_link_process_token_hash:string}>('SELECT * FROM grow_make_link_bindings WHERE intent_id=$1',[intentId])
  if(!bindingRow)throw new Error('simulation_binding_required')
  const receivedAt=new Date().toISOString()
  const body=simulatedCallbackBody(intent,bindingRow,consent,choice,receivedAt)
  const normalized=normalizeGrowMakeCallback(body)
  if(!normalized.ok)throw new Error('invalid_callback')
  const decision=evaluateGrowMakeDecision({intent:toDecisionIntent({...intent,provider:'grow_make',environment:'sandbox',
    currency:'ILS',reference:intent.grow_make_reference}),binding:bindingRow,callback:normalized.value,previous:null,now:receivedAt})
  if(choice==='success'?decision.kind!=='accept':decision.kind!=='review'||decision.reason!=='status_mismatch')throw new Error('simulation_decision_mismatch')
  const {receipt}=growNotification({...body,data:{...body.data,paymentLinkProcessId:intent.expected_page_id}})
  return {courseId:intent.course_id,receivedAt,grow:receipt,decisionDigest:decision.digest,contractVersion:GROW_MAKE_CONTRACT_VERSION}
  })()
  const {rows:[inbox]}=await db.query("INSERT INTO webhook_inbox(provider,external_event_id,payload) VALUES('payment_simulation',$1,$2) RETURNING id,payload",[intentId,JSON.stringify(payload)])
  await processGrowPayment(db,inbox,null,undefined,context)
  const {rows:[payment]}=await db.query('SELECT id,outcome,user_id FROM payments WHERE inbox_id=$1',[inbox.id])
  if(!payment)throw new Error('payment_required')
  if(choice==='success'){
   if(!['enrolled','already_enrolled'].includes(payment.outcome)||payment.user_id!==learner.id)throw new Error('simulation_settlement_failed')
   const {rows:[enrollment]}=await db.query('SELECT id FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[learner.id,intent.course_id])
   if(!enrollment)throw new Error('enrollment_required')
   if(run.journey==='conversion'){
    const {rows:[entry]}=await db.query(`SELECT * FROM course_waitlist_entries WHERE id=$1 AND course_id=$2 AND email_normalized=$3 AND request_wording_version=$4 FOR UPDATE`,[run.entry_id,intent.course_id,learner.email,'payment-simulation-masa-v1'])
    if(!entry||!['waiting','notified'].includes(entry.status)||entry.converted_at||entry.unsubscribed_at||run.invitation_status!=='redeeming')throw new Error('simulation_entry_unavailable')
    await settleWaitlistEntry(db,entry.id,entry.status,enrollment.id)
   }
   await db.query("UPDATE payment_simulation_checkouts SET status='settled',invitation_status=CASE WHEN journey='conversion' THEN 'redeemed' ELSE 'none' END WHERE id=$1",[intentId])
  }else{
   await db.query("UPDATE checkout_intents SET status='review',payment_id=$2 WHERE id=$1",[intentId,payment.id])
   await db.query("UPDATE payment_simulation_checkouts SET status='failed',invitation_status=CASE WHEN journey='conversion' THEN 'active' ELSE 'none' END WHERE id=$1",[intentId])
  }
  if(growMakeFeatureEnabled()&&choice==='success')await db.query("UPDATE payments SET decision_digest=$2,approval_eligible=true,approval_outcome=$3,approval_attempts=1 WHERE id=$1 AND provider='simulation'",[payment.id,'decisionDigest' in payload?payload.decisionDigest:null,options.approvalFailure?'failed':'approved'])
  return payment.outcome as string
 })
}

/** Minimal owned evidence for hosted QA; no collection enumeration or personal data. */
export async function simulationEvidence(pool:Pool,user:unknown,id:string) {
 const run=await requireSimulationCheckout(pool,id,user)
 const {rows:[row]}=await pool.query(`SELECT i.price_minor,i.currency,i.status,i.grow_make_reference,p.provider,p.outcome,
 (SELECT count(*)::int FROM enrollments WHERE user_id=$2 AND course_id=i.course_id AND revoked_at IS NULL) access,
 (SELECT status FROM course_waitlist_entries WHERE id=$3) waitlist,
 (SELECT mode FROM course_registration_policies WHERE course_id=i.course_id) public_mode
 FROM checkout_intents i LEFT JOIN payments p ON p.id=i.payment_id WHERE i.id=$1`,[id,run.learner_id,run.entry_id])
 const {grow_make_reference,...legacy}=row
 return {...legacy,...(growMakeFeatureEnabled()?{grow_make_reference,contract_version:GROW_MAKE_CONTRACT_VERSION}:{}),price_minor:Number(row.price_minor),journey:run.journey,
  invitation:run.invitation_status,simulation_status:run.status}
}
