import {readGrowMakeConfig} from '../offering/grow-make-config.ts'
import {offeringOptions} from '../offering/store.ts'
import {noSimulationRecipientSql} from '../emails/simulation-exclusion.ts'
import {simulationOffering,type SimulationContext} from '../simulation/policy.ts'
import {assertConversionRuntime} from './runtime-role.ts'
import {createHash} from 'node:crypto'
import {dispatchBatch,launchTransport,type DispatchTransport} from './dispatch.ts'
import {inTransaction,type Pool,type Connection} from '../database/transaction.ts'
import {approvedPolicy,offeringFromRow} from '../offering/store.ts'
import {resolveCourseOffering} from '../offering/domain.ts'
import {senderSettings,defaultSender} from '../emails/config.ts'
import {activeSuppressionSql} from '../emails/suppression.ts'
import {reportingSQL} from '../waitlist/policy.ts'
import {allowedWording,assertUnlimited,batchTiming,emailEligible,eligibleStatus,fail,manualAcknowledgment,priorityDuration,requireFeature,type Registration} from './policy.ts'
import {registrationLink,renderConversion,snapshotDigest,sourceDigest,templateVersion} from './templates.ts'
export async function transaction<T>(pool:Pool,work:(db:Connection)=>Promise<T>,repeatable=false) {
  requireFeature()
  return inTransaction(pool,async db=>{
    if(repeatable)await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='8s'; SELECT set_config('conversion.command','authorized',true); SELECT set_config('waitlist.command','authorized',true)")
    return work(db)
  })
}
export async function journal(db:Connection,offeringId:number|null,kind:string,actor:string,details:unknown,commandId:string|null=null) {
  await db.query('INSERT INTO conversion_journal(offering_id,kind,actor,details,command_id,occurred_at) VALUES($1,$2,$3,$4,$5,clock_timestamp())',[offeringId,kind,actor,JSON.stringify(details),commandId])
}
export async function dbNow(db:Pick<Pool,'query'>) {return new Date((await db.query('SELECT clock_timestamp() AS now')).rows[0].now)}
export const deadlineLabel=(date:Date)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'}).format(date)
export async function lockOffering(db:Connection,courseId:number) {
  const {rows:[o]}=await db.query<Registration>('SELECT * FROM registration_offerings WHERE course_id=$1 FOR UPDATE',[courseId])
  if (!o) fail('offering_required')
  return o
}
export async function courseReadiness(db:Connection,courseId:number,simulation?:SimulationContext,personalLinks=false) {
  const {rows:[row]}=await db.query('SELECT * FROM courses WHERE id=$1 FOR SHARE',[courseId])
  if (!row) fail('course_unavailable')
  const c=offeringFromRow({...row,commerce_registration_mode:'open'})
  if (resolveCourseOffering(simulationOffering(c,simulation),new Date(),personalLinks?{...offeringOptions(),personalLinks:true,correlationReady:true}:{}).state!=='open' || !c.landing.consentRevision || !await approvedPolicy(db,c.landing.consentRevision,'consent') || c.landing.screeningPolicy && !await approvedPolicy(db,c.landing.screeningPolicy,'screening')) fail('checkout_not_ready')
  return row
}
export async function replay(db:Connection,commandId:string,actor:number,courseId:number,input:unknown) {
  await db.query('SELECT pg_advisory_xact_lock(734850,hashtext($1))',[commandId])
  const {rows:[event]}=await db.query('SELECT * FROM conversion_journal WHERE command_id=$1',[commandId])
  if (!event) return null
  if(event.actor!==String(actor)||event.details.courseId!==courseId||event.details.inputDigest!==snapshotDigest(input)) fail('command_replay_conflict')
  return event.details.result
}
export async function execute(pool:Pool,courseId:number,actor:number,input:{commandId:string;expectedRevision:number;action:string;[key:string]:unknown}) {
  return transaction(pool,async db=>{
    const old=await replay(db,input.commandId,actor,courseId,input)
    if(old) return old
    await db.query('SELECT pg_advisory_xact_lock(734852,$1)',[courseId])
    let {rows:[o]}=await db.query<Registration>('SELECT * FROM registration_offerings WHERE course_id=$1 FOR UPDATE',[courseId])
    if(Number(o?.revision??0)!==input.expectedRevision) fail('stale_revision')
    if(input.action==='save') {
      if(o && !['draft','closed'].includes(o.state)) fail('close_before_editing')
      const cohortId=Number(input.cohortId)||null
      const {rows:[cohort]}=await db.query('SELECT * FROM course_cohorts WHERE id=$1 AND course_id=$2',[cohortId,courseId])
      if(cohortId&&!cohort)fail('invalid_cohort',422)
      const delivery=cohort?.delivery_type??'recorded'
      if(input.capacity && delivery==='recorded')fail('recorded_unlimited',422)
      const capacity=input.capacity?Number(input.capacity):null
      if(capacity!==null&&(!Number.isSafeInteger(capacity)||capacity<1))fail('invalid_capacity',422)
      const minimum=input.recommendedMinimum?Number(input.recommendedMinimum):null
      if(minimum!==null&&(!Number.isSafeInteger(minimum)||minimum<1))fail('invalid_minimum',422)
      const result=await db.query<Registration>(`INSERT INTO registration_offerings(course_id,cohort_id,delivery_type,priority,capacity,recommended_minimum,draft)
       VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(course_id) DO UPDATE SET cohort_id=$2,delivery_type=$3,priority=$4,capacity=$5,recommended_minimum=$6,draft=$7,state='draft',revision=registration_offerings.revision+1,opening_revision=registration_offerings.opening_revision+1,starts_at=NULL,expires_at=NULL,updated_at=now() RETURNING *`,[courseId,cohortId,delivery,input.priority!==false,capacity,minimum,JSON.stringify({cohortId,priority:input.priority!==false,capacity,recommendedMinimum:minimum})])
      o=result.rows[0]
    } else {
      if(!o)fail('offering_required')
      if(input.action==='confirm') {
        if(o.state!=='draft')fail('draft_required')
        assertUnlimited(o);await courseReadiness(db,courseId,undefined,readGrowMakeConfig()?.creationEnabled===true)
        await db.query("UPDATE registration_offerings SET state=$2::varchar,public_opened_at=CASE WHEN $2::varchar='public_open' THEN clock_timestamp() ELSE NULL END,revision=revision+1,updated_at=now() WHERE id=$1",[o.id,o.priority?'ready':'public_open'])
      } else if(input.action==='public') {
        if(o.state!=='priority_open'||!o.expires_at||+(await dbNow(db))<+new Date(o.expires_at))fail('priority_not_expired')
        assertUnlimited(o);await courseReadiness(db,courseId,undefined,readGrowMakeConfig()?.creationEnabled===true)
        await db.query("UPDATE registration_offerings SET state='public_open',public_opened_at=clock_timestamp(),revision=revision+1,updated_at=now() WHERE id=$1",[o.id])
        await db.query("UPDATE conversion_dispatches SET status='cancelled',updated_at=now() WHERE offering_id=$1 AND status='approved'",[o.id])
      } else if(input.action==='cancel') {
        await db.query("UPDATE registration_offerings SET state='closed',revision=revision+1,updated_at=now() WHERE id=$1",[o.id])
        await db.query("UPDATE waitlist_invitations SET status='cancelled',updated_at=now() WHERE offering_id=$1 AND status IN ('prepared','active','redeeming')",[o.id])
        await db.query("UPDATE conversion_dispatches SET status='cancelled',updated_at=now() WHERE offering_id=$1 AND status<>'cancelled'",[o.id])
      } else fail('invalid_command',422)
    }
    const {rows:[result]}=await db.query('SELECT * FROM registration_offerings WHERE id=$1',[o.id])
    // Compatibility policy cannot open an opted-in offering; the resolver owns that decision.
    await db.query("INSERT INTO course_registration_policies(course_id,mode) VALUES($1,'closed') ON CONFLICT(course_id) DO UPDATE SET mode='closed',revision=course_registration_policies.revision+1,updated_at=now()",[courseId])
    await journal(db,o.id,input.action,String(actor),{courseId,inputDigest:snapshotDigest(input),result},input.commandId)
    return result
  })
}
export type Recipient = {id:number;email_normalized:string;phone_normalized:string|null;full_name:string;request_wording_version:string;invitation_id?:number}
export type BatchSnapshot = {courseId:number;offeringId:number;revision:number;openingRevision:number;kind:'opening'|'reminder';deadline:string;expiresAt:string|null;templateVersion:string;sourceDigest:string;link:string;courseTitle:string;from:{email:string;name:string};replyTo:string;recipients:Recipient[];count:number;audienceDigest:string;cutoff:number;after:number;next:number|null}
export async function preview(db:Pick<Pool,'query'>,courseId:number,kind:'opening'|'reminder',after=0,visit?:(rows:Recipient[])=>Promise<void>):Promise<{snapshot:BatchSnapshot;digest:string;sample:ReturnType<typeof renderConversion>;fallback:ReturnType<typeof renderConversion>}> {
  requireFeature()
  if(after!==0)fail('complete_audience_required')
  const {rows:[o]}=await db.query<Registration>('SELECT * FROM registration_offerings WHERE course_id=$1',[courseId])
  if(!o || !o.priority || (kind==='opening'?o.state!=='ready':o.state!=='priority_open'))fail('priority_plan_required')
  assertUnlimited(o)
  const now=await dbNow(db)
  if(kind==='reminder'&&!batchTiming(kind,o,now))fail('reminder_outside_window')
  const {rows:[c]}=await db.query('SELECT title,slug FROM courses WHERE id=$1',[courseId])
  const exclusions=reportingSQL('e')
  const {rows:[bound]}=await db.query('SELECT coalesce(max(id),0)::int cutoff FROM course_waitlist_entries WHERE course_id=$1',[courseId])
  const cutoff=Number(bound.cutoff),hash=createHash('sha256'),recipients:Recipient[]=[]
  let count=0,cursor=after
  for(;;) {
  const {rows}=await db.query<Recipient>(`SELECT e.id,e.email_normalized,e.phone_normalized,e.full_name,e.request_wording_version ${kind==='reminder'?',i.id AS invitation_id':''}
   FROM course_waitlist_entries e ${kind==='reminder'?"JOIN waitlist_invitations i ON i.entry_id=e.id JOIN conversion_recipients r ON r.invitation_id=i.id AND r.kind='opening' AND r.status='sent'":''}
   WHERE ${exclusions.text} AND e.course_id=$4 AND e.id>$5 AND e.id<=${cutoff} AND e.status IN ('waiting','notified') AND e.converted_at IS NULL AND e.email_normalized IS NOT NULL
   AND ${noSimulationRecipientSql()} AND ${activeSuppressionSql('e.email_normalized')} AND e.request_wording_version=ANY($6::text[])
   AND NOT EXISTS(SELECT 1 FROM users u JOIN enrollments n ON n.user_id=u.id WHERE n.course_id=e.course_id AND n.revoked_at IS NULL AND lower(trim(u.email))=e.email_normalized)
   ${kind==='reminder'?"AND i.offering_id=$7 AND i.opening_revision=$8 AND i.status='active' AND NOT EXISTS(SELECT 1 FROM conversion_recipients m JOIN conversion_dispatches md ON md.id=m.batch_id WHERE m.invitation_id=i.id AND m.kind='reminder' AND md.status='approved')":''}
   ORDER BY e.id LIMIT 200`,[...exclusions.values,courseId,cursor,(process.env.WAITLIST_CONVERSION_CONSENT_VERSIONS||'').split(',').filter(Boolean),...(kind==='reminder'?[o.id,o.opening_revision]:[])])
  for(const row of rows){hash.update(JSON.stringify(row)+'\n');count++;if(recipients.length<5)recipients.push(row)}
  if(visit)await visit(rows)
  if(rows.length<200)break
  cursor=rows[rows.length-1].id
  }
  const audienceDigest=hash.digest('hex')
  const sender=senderSettings()
  if(sender.warnings.length||sender.from.email!==defaultSender.email||sender.replyTo!==defaultSender.replyTo)fail('protected_sender_required')
  const expiresAt=kind==='reminder'?new Date(o.expires_at!).toISOString():null
  const deadline=deadlineLabel(kind==='opening'?new Date(+now+priorityDuration):new Date(o.expires_at!))
  const snapshot:BatchSnapshot={courseId,offeringId:o.id,revision:Number(o.revision),openingRevision:Number(o.opening_revision),kind,deadline,expiresAt,templateVersion,sourceDigest,link:registrationLink(process.env.WAITLIST_ORIGIN||process.env.SERVER_URL||'',String(c.slug)),courseTitle:String(c.title),from:sender.from,replyTo:sender.replyTo!,recipients,count,audienceDigest,cutoff,after,next:null}
  const sample={courseTitle:snapshot.courseTitle,deadline,link:snapshot.link,firstName:recipients[0]?.full_name.split(' ')[0]||'Sample'}
  return {snapshot,digest:snapshotDigest(snapshot),sample:renderConversion(kind,sample),fallback:renderConversion(kind,{...sample,firstName:''})}
}
export async function prepareBatch(pool:Pool,courseId:number,actor:number,input:{commandId:string;kind:'opening'|'reminder';digest:string;after:number}) {
 return transaction(pool,async db=>{
  const old=await replay(db,input.commandId,actor,courseId,input);if(old)return old
  const o=await lockOffering(db,courseId)
  const p=await preview(db,courseId,input.kind,input.after)
  if(p.digest!==input.digest)fail('stale_snapshot')
  if(!p.snapshot.recipients.length)fail('no_recipients')
  const {rows:previous}=await db.query("SELECT id,status FROM conversion_dispatches WHERE offering_id=$1 AND opening_revision=$2 AND kind=$3 AND status<>'cancelled'",[o.id,o.opening_revision,input.kind])
  if(previous.some(b=>b.status==='approved'))fail('opening_batch_exists')
  await db.query("UPDATE conversion_dispatches SET status='cancelled',updated_at=now() WHERE offering_id=$1 AND opening_revision=$2 AND kind=$3 AND status='prepared'",[o.id,o.opening_revision,input.kind])
  const {rows:[batch]}=await db.query('INSERT INTO conversion_dispatches(offering_id,opening_revision,kind,snapshot,digest) VALUES($1,$2,$3,$4,$5) RETURNING id',[o.id,o.opening_revision,input.kind,JSON.stringify(p.snapshot),p.digest])
  const built=await preview(db,courseId,input.kind,input.after,async page=>{for(const e of page) {
   const {rows:[i]}=await db.query("INSERT INTO waitlist_invitations(entry_id,offering_id,opening_revision) VALUES($1,$2,$3) ON CONFLICT(entry_id,offering_id,opening_revision) DO UPDATE SET updated_at=waitlist_invitations.updated_at RETURNING id",[e.id,o.id,o.opening_revision])
   await db.query("INSERT INTO conversion_recipients(batch_id,invitation_id,kind,email) VALUES($1,$2,$3,$4) ON CONFLICT(invitation_id,kind) DO UPDATE SET batch_id=$1 WHERE conversion_recipients.status='pending'",[batch.id,i.id,input.kind,e.email_normalized])
  }})
  if(built.digest!==p.digest)fail('stale_snapshot')
  await journal(db,o.id,'batch_prepared',String(actor),{courseId,inputDigest:snapshotDigest(input),result:{id:batch.id,digest:p.digest},batchId:batch.id,digest:p.digest},input.commandId)
  return {id:batch.id,digest:p.digest}
 },true)
}
export async function approveBatch(pool:Pool,courseId:number,actor:number,input:{commandId:string;batchId:number;digest:string;expectedRevision:number;acknowledgment:string;commitAtExpiry:boolean},provider?:DispatchTransport) {
 const transport=launchTransport(provider)
 if(!transport.noNetwork)await assertConversionRuntime(pool)
 const result=await transaction(pool,async db=>{
  const old=await replay(db,input.commandId,actor,courseId,input);if(old)return old
  const o=await lockOffering(db,courseId)
  const {rows:[b]}=await db.query('SELECT * FROM conversion_dispatches WHERE id=$1 AND offering_id=$2 FOR UPDATE',[input.batchId,o.id])
  if(!b||b.status!=='prepared'||b.digest!==input.digest||Number(o.revision)!==input.expectedRevision||Number(b.opening_revision)!==Number(o.opening_revision))fail('stale_snapshot')
  if(input.acknowledgment!==manualAcknowledgment||input.commitAtExpiry!==true)fail('manual_opening_commitment_required',422)
  const now=await dbNow(db),snapshot=b.snapshot as BatchSnapshot
  assertUnlimited(o);await courseReadiness(db,courseId,undefined,readGrowMakeConfig()?.creationEnabled===true)
  if(b.kind==='opening') {
   if(o.state!=='ready'||o.starts_at)fail('opening_already_launched')
   const expiry=new Date(+now+priorityDuration)
   if(snapshot.deadline!==deadlineLabel(expiry))fail('deadline_changed_preview_again')
   await db.query("UPDATE registration_offerings SET state='priority_open',starts_at=$2,expires_at=$3,revision=revision+1,updated_at=now() WHERE id=$1",[o.id,now,expiry])
   await db.query("UPDATE waitlist_invitations SET status='active',expires_at=$3,updated_at=now() WHERE offering_id=$1 AND opening_revision=$2 AND status='prepared' AND id IN (SELECT invitation_id FROM conversion_recipients WHERE batch_id=$4)",[o.id,o.opening_revision,expiry,b.id])
  } else if(!batchTiming('reminder',o,now))fail('reminder_outside_window')
  await db.query("UPDATE conversion_dispatches SET status='approved',approved_by=$2,approved_at=$3,updated_at=now() WHERE id=$1",[b.id,actor,now])
  const result={id:b.id,startsAt:b.kind==='opening'?now:o.starts_at,expiresAt:b.kind==='opening'?new Date(+now+priorityDuration):o.expires_at,revision:Number(o.revision)+(b.kind==='opening'?1:0)}
  await journal(db,o.id,'batch_launched',String(actor),{courseId,inputDigest:snapshotDigest(input),result,batchId:b.id,digest:b.digest,acknowledgment:input.acknowledgment,commitAtExpiry:true},input.commandId)
  return result
 })
 await dispatchBatch(pool,courseId,input.batchId,actor,transport)
 return result
}
export async function currentEligibility(db:Pick<Pool,'query'>,entryId:number) {
 const {rows:[e]}=await db.query('SELECT * FROM course_waitlist_entries WHERE id=$1',[entryId])
 if(!e||!eligibleStatus(e.status)||e.converted_at||!allowedWording(e.request_wording_version)||!emailEligible(e.email_normalized,e.id,e.phone_normalized))return null
 const {rows}=await db.query(`SELECT e.id FROM course_waitlist_entries e WHERE e.id=$1 AND ${noSimulationRecipientSql()} AND ${activeSuppressionSql('e.email_normalized')} AND NOT EXISTS(SELECT 1 FROM users u JOIN enrollments n ON n.user_id=u.id WHERE n.course_id=e.course_id AND n.revoked_at IS NULL AND lower(trim(u.email))=e.email_normalized)`,[entryId])
 return rows.length?e:null
}
export async function workspace(pool:Pool,courseId:number) {
 requireFeature()
 const exclusions=reportingSQL('e')
 const [{rows:[offering]},{rows:cohorts},{rows:counts},{rows:batches}]=await Promise.all([
  pool.query('SELECT * FROM registration_offerings WHERE course_id=$1',[courseId]),pool.query('SELECT id,label,delivery_type FROM course_cohorts WHERE course_id=$1 ORDER BY id',[courseId]),
  pool.query(`SELECT e.status,count(*)::int count FROM course_waitlist_entries e WHERE ${exclusions.text} AND e.course_id=$4 AND NOT EXISTS(SELECT 1 FROM users u JOIN enrollments n ON n.user_id=u.id WHERE n.course_id=e.course_id AND n.revoked_at IS NULL AND lower(trim(u.email))=e.email_normalized) GROUP BY e.status`,[...exclusions.values,courseId]),
  pool.query('SELECT d.id,d.kind,d.status,d.digest,d.approved_at,(SELECT jsonb_object_agg(status,n) FROM (SELECT status,count(*) n FROM conversion_recipients WHERE batch_id=d.id GROUP BY status) summary) AS results FROM conversion_dispatches d JOIN registration_offerings o ON o.id=d.offering_id WHERE o.course_id=$1 ORDER BY d.id DESC LIMIT 20',[courseId])])
 return {offering:offering??null,cohorts,counts,batches,now:await dbNow(pool),manualAcknowledgment,transportEnabled:false}
}/** Read the immutable prepared snapshot after navigation/reload; no recipient mutations. */
export async function batchPreview(pool:Pool,courseId:number,batchId:number) {
 requireFeature()
 const {rows:[b]}=await pool.query('SELECT d.* FROM conversion_dispatches d JOIN registration_offerings o ON o.id=d.offering_id WHERE o.course_id=$1 AND d.id=$2',[courseId,batchId])
 if(!b)fail('batch_unavailable',404)
 const snapshot=b.snapshot as BatchSnapshot
 const input={courseTitle:snapshot.courseTitle,firstName:snapshot.recipients[0]?.full_name.split(' ')[0]||'Sample',deadline:snapshot.deadline,link:snapshot.link}
 return {snapshot,digest:b.digest,sample:renderConversion(snapshot.kind,input),fallback:renderConversion(snapshot.kind,{...input,firstName:''})}
}
