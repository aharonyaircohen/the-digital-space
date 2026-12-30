import {conversionCohortReady} from '../emails/readiness/store.ts'
import type {Pool} from '../database/transaction.ts'
import {emailProvider,type EmailProvider} from '../emails/provider.ts'
import {readEmailConfig,senderSettings,defaultSender} from '../emails/config.ts'
import {lockSuppressionAddressSql} from '../emails/normalize-address.ts'
import {isAllowedEmailType,readEmailPolicy} from '../emails/policy.ts'
import {transaction,lockOffering,dbNow,currentEligibility,journal,type BatchSnapshot} from './store.ts'
import {batchTiming,fail,transportEnabled,type Registration} from './policy.ts'
import {renderConversion} from './templates.ts'
import {optOutUrl} from './opt-out.ts'
export type DispatchTransport=EmailProvider & {noNetwork?:true}
export function launchTransport(provider?:DispatchTransport):DispatchTransport {
 const config=readEmailConfig()
 if(!isAllowedEmailType(config,'waitlist-conversion'))fail('email_type_not_allowed',403)
 if(provider?.noNetwork===true && process.env.APP_ENV==='local')return provider
 if(!transportEnabled())fail('transport_disabled',503)
 const sender=senderSettings()
 if(!config.enabled||sender.from.email!==defaultSender.email||sender.replyTo!==defaultSender.replyTo||config.transport||config.provider!=='brevo')fail('protected_transport_required')
 const transport=provider??emailProvider(config)
 if(transport.dryRun)fail('real_transport_required')
 return transport
}
/** Explicit invocation only. A committed intent precedes each transport call. No scheduler hook. */
export async function dispatchBatch(pool:Pool,courseId:number,batchId:number,actor:number,provider?:DispatchTransport) {
 if(!isAllowedEmailType(readEmailPolicy(),'waitlist-conversion'))return {disabled:true,sent:0}
 if(!transportEnabled()&&!provider?.noNetwork)return {disabled:true,sent:0}
 const transport=launchTransport(provider),config=readEmailConfig(),canSend=()=>transport.noNetwork===true||transportEnabled()
 const {rows:[offering]}=await pool.query<Registration>('SELECT * FROM registration_offerings WHERE course_id=$1',[courseId])
 if(!offering||!await conversionCohortReady(pool,courseId,offering.cohort_id))return {disabled:true,sent:0}
 const {rows:recipients}=await pool.query("SELECT id FROM conversion_recipients WHERE batch_id=$1 AND status='pending' ORDER BY id LIMIT 200",[batchId])
 let sent=0
 for(const row of recipients) {
  const claim=await transaction(pool,async db=>{
   const o=await lockOffering(db,courseId)
   if(!await conversionCohortReady(db,courseId,o.cohort_id))return null
   const {rows:[b]}=await db.query('SELECT * FROM conversion_dispatches WHERE id=$1 AND offering_id=$2 FOR UPDATE',[batchId,o.id])
   if(!b||b.status!=='approved'||Number(b.opening_revision)!==Number(o.opening_revision))return null
   const {rows:[r]}=await db.query("SELECT r.*,i.entry_id FROM conversion_recipients r JOIN waitlist_invitations i ON i.id=r.invitation_id WHERE r.id=$1 AND r.batch_id=$2 AND r.status='pending' FOR UPDATE OF r",[row.id,batchId])
   if(!r)return null
   const now=await dbNow(db),e=await currentEligibility(db,r.entry_id)
   if(!e||!batchTiming(b.kind,o,now)||!canSend()||config.allowlist&&!config.allowlist.includes(r.email)) {
    await db.query("UPDATE conversion_recipients SET status=$2,reason='eligibility_or_window',updated_at=now() WHERE id=$1",[r.id,e?'expired':'skipped'])
    await journal(db,o.id,'recipient_skipped',String(actor),{batchId,recipientId:r.id});return null
   }
   await db.query("UPDATE conversion_recipients SET status='sending',attempts=attempts+1,updated_at=now() WHERE id=$1",[r.id])
   await journal(db,o.id,'dispatch_intent',String(actor),{batchId,recipientId:r.id,invitationId:r.invitation_id,digest:b.digest,attempt:r.attempts+1})
   return {r,e,o,b,snapshot:b.snapshot as BatchSnapshot}
  })
  if(!claim)continue
  // The shared address lock is held from the final suppression read through submission.
  // Masa date/readiness locks additionally cover the final check through submission.
  const result=await (async()=>{
   const db=await pool.connect()
   try {
    await db.query('BEGIN');await db.query(lockSuppressionAddressSql,[claim.r.email])
    const e=await currentEligibility(db,claim.r.entry_id)
    const {rows:[fresh]}=await db.query<Registration>('SELECT * FROM registration_offerings WHERE id=$1',[claim.o.id])
    const {rows:[b]}=await db.query('SELECT status FROM conversion_dispatches WHERE id=$1',[batchId])
    const {rows:[attempt]}=await db.query('SELECT status,attempts FROM conversion_recipients WHERE id=$1',[claim.r.id])
    if(attempt?.status!=='sending'||Number(attempt.attempts)!==Number(claim.r.attempts)+1)return {ok:false as const,code:'attempt_superseded',outcome:'rejected' as const}
    if(!e||!fresh||b?.status!=='approved'||Number(fresh.opening_revision)!==Number(claim.o.opening_revision)||!batchTiming(claim.b.kind,fresh,await dbNow(db))||!canSend()||!await conversionCohortReady(db,courseId,fresh.cohort_id,true))return {ok:false as const,code:'final_policy_denied',outcome:'rejected' as const}
    const s=claim.snapshot
    const rendered=renderConversion(claim.b.kind,{courseTitle:s.courseTitle,firstName:e.full_name.split(' ')[0],deadline:s.deadline,link:s.link})
    return await transport.send({...rendered,to:{email:claim.r.email,name:e.full_name},unsubscribeUrl:optOutUrl(config.serverURL||process.env.WAITLIST_ORIGIN!,config.linkSecret||process.env.PAYLOAD_SECRET||'',e.id,e.course_id),tags:['waitlist-conversion',claim.b.kind],idempotencyKey:claim.r.idempotency_key})
   } finally {await db.query('ROLLBACK').catch(()=>{});db.release()}
  })().catch(()=>({ok:false as const,code:'transport_exception',outcome:'unknown' as const}))
  // Persistence failure leaves committed sending intent. Never select sending for resend.
  try {await transaction(pool,async db=>{
   const o=await lockOffering(db,courseId)
   const {rows:[r]}=await db.query('SELECT * FROM conversion_recipients WHERE id=$1 FOR UPDATE',[claim.r.id])
   if(r.status!=='sending'||Number(r.attempts)!==Number(claim.r.attempts)+1)fail('recipient_state_changed')
   const status=result.ok?'sent':result.outcome==='unknown'?'unknown':'failed'
   await db.query('UPDATE conversion_recipients SET status=$2,provider_id=$3,reason=$4,updated_at=now() WHERE id=$1',[r.id,status,result.ok?result.messageId:null,result.ok?null:result.code])
   if(result.ok) {
    const {rows:[e]}=await db.query('SELECT * FROM course_waitlist_entries WHERE id=$1 FOR UPDATE',[claim.e.id])
    if(e.status==='waiting') {
     await db.query("UPDATE course_waitlist_entries SET status='notified',notified_at=coalesce(notified_at,now()),status_changed_at=now(),revision=revision+1,updated_at=now() WHERE id=$1",[e.id])
     await db.query("INSERT INTO course_waitlist_status_events(entry_id,from_status,to_status,reason,service_actor,occurred_at) VALUES($1,'waiting','notified','approved_notification','conversion_dispatch',now())",[e.id])
    }
   }
   await journal(db,o.id,'dispatch_result',String(actor),{batchId,recipientId:r.id,status,providerId:result.ok?result.messageId:null})
  })}catch {
   // The committed sending intent remains nonretryable even if this follow-up also fails.
   await transaction(pool,async db=>{const o=await lockOffering(db,courseId);await db.query("UPDATE conversion_recipients SET status='unknown',reason='result_persistence_failed',updated_at=now() WHERE id=$1 AND status='sending' AND attempts=$2",[claim.r.id,Number(claim.r.attempts)+1]);await journal(db,o.id,'dispatch_result_unknown',String(actor),{recipientId:claim.r.id})}).catch(()=>{})
   continue
  }
  if(result.ok)sent++
 }
 return {disabled:false,sent}
}

/** Positive non-delivery evidence is mandatory, including abandoned sending intents. */
export async function reconcileDelivery(pool:Pool,courseId:number,actor:number,input:{recipientId:number;provenNotDelivered:boolean;reauthorize:boolean;evidenceReference:string}) {
 return transaction(pool,async db=>{
  const o=await lockOffering(db,courseId)
  if(!await conversionCohortReady(db,courseId,o.cohort_id))fail('cohort_email_not_ready')
  const {rows:[r]}=await db.query('SELECT r.*,d.status AS batch_status,d.kind AS batch_kind,d.opening_revision FROM conversion_recipients r JOIN conversion_dispatches d ON d.id=r.batch_id WHERE r.id=$1 AND d.offering_id=$2 FOR UPDATE OF r',[input.recipientId,o.id])
  if(!r||!['unknown','failed'].includes(r.status)||input.provenNotDelivered!==true||input.reauthorize!==true||!input.evidenceReference.trim())fail('positive_non_delivery_evidence_required')
  if(Number(r.attempts)>=3)fail('retry_limit_reached')
  const elapsed=+(await dbNow(db))-+new Date(r.updated_at)
  if(elapsed<(r.status==='unknown'?30*60_000:Number(r.attempts)*5*60_000))fail('retry_not_due')
  if(r.batch_status!=='approved'||Number(r.opening_revision)!==Number(o.opening_revision)||!batchTiming(r.batch_kind,o,await dbNow(db)))fail('retry_window_closed')
  await db.query("UPDATE conversion_recipients SET status='pending',reason='human_reauthorized',updated_at=now() WHERE id=$1",[r.id])
  await journal(db,o.id,'delivery_reauthorized',String(actor),{recipientId:r.id,priorStatus:r.status,evidenceReference:input.evidenceReference,provenNotDelivered:true,reauthorized:true})
  return {recipientId:r.id,status:'pending',reason:'human_reauthorized'}
 })
}
