import {createHmac} from 'node:crypto'
import type {Connection,Pool} from '../database/transaction.ts'
import {inTransaction} from '../database/transaction.ts'
import {activationReady,WaitlistError} from '../waitlist/policy.ts'
import {available,audit,setModeOnConnection} from '../waitlist/postgres.ts'
import {decimalToMinor} from './domain.ts'
import {reconcileOfferingOnConnection} from './store.ts'
import {approvedManifest} from './approved-manifests.ts'
import {syncInput,type SyncStatus,type SyncCode} from './admin-sync-contract.ts'

type State={course:Record<string,unknown>;policy:Record<string,unknown>|null;configuration:Record<string,unknown>|null;cohorts:Record<string,unknown>[];journal:Record<string,unknown>|null;approved:Awaited<ReturnType<typeof approvedManifest>>}
/** Course-first locking also serializes insertion of an absent policy. */
async function readState(db:Connection,id:number,lock:boolean):Promise<State> {
  const {rows:[course]}=await db.query('SELECT * FROM courses WHERE id=$1'+(lock?' FOR UPDATE':''),[id])
  if (!course) throw new WaitlistError(404,'course_unavailable')
  const {rows:[journal]}=await db.query('SELECT * FROM offering_migration_journal WHERE course_id=$1'+(lock?' FOR UPDATE':''),[id])
  const approved=course.commerce_reconciled===true ? null : await approvedManifest(db,id,lock)
  const {rows:[policy]}=await db.query('SELECT * FROM course_registration_policies WHERE course_id=$1'+(lock?' FOR UPDATE':''),[id])
  const {rows:[configuration]}=await db.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1'+(lock?' FOR SHARE':''),[id])
  const {rows:cohorts}=await db.query('SELECT id,mode,revision FROM course_cohorts WHERE course_id=$1 ORDER BY id'+(lock?' FOR SHARE':''),[id])
  return {course,policy:policy??null,configuration:configuration??null,cohorts,journal:journal??null,approved}
}
const satisfied=({course:c,policy:p}:State)=>c.commerce_reconciled===true&&p?.mode==='waitlist'&&c.commerce_registration_mode==='interest'&&c.interest_form_open===false
function status(state:State):SyncStatus {
  const {course:c,policy:p,journal:j,approved:a}=state
  const blockers:SyncCode[]=[]
  if (!activationReady()) blockers.push('activation_required')
  if (!available(c)) blockers.push('course_blocked')
  if (!state.configuration) blockers.push('configuration_required')
  if (c.commerce_reconciled!==true) {
    if (j?.reconciliation) blockers.push('evidence_conflict')
    else if (!j || !a) blockers.push('evidence_required')
    else if (decimalToMinor((j.prices as Record<string,unknown>)?.verification)===null || ['verification','landing','journey'].some(k=>(j.hashes as Record<string,string>)?.[k]!==a.manifest.hashes[k])) blockers.push('evidence_conflict')
  }
  const secret=process.env.PAYLOAD_SECRET
  if (!secret) throw new WaitlistError(503,'temporarily_unavailable')
  // HMAC makes the coherent state version opaque, including unpublished configuration/evidence.
  const version=createHmac('sha256',secret).update(JSON.stringify({...state,activation:activationReady(),forceClosed:process.env.OFFERING_CHECKOUT_CLOSED==='true'})).digest('hex')
  const mode=p?.mode
  return {courseId:Number(c.id),reconciled:c.commerce_reconciled===true,policyMode:mode==='waitlist'||mode==='open'||mode==='closed'?mode:null,
    commerceMode:String(c.commerce_registration_mode??'closed'),commerceRevision:Number(c.commerce_revision??0),policyRevision:Number(p?.revision??0),
    eligible:blockers.length===0,blockers,effectiveActive:blockers.length===0&&satisfied(state),cohortOverrides:state.cohorts.some(c=>c.mode!==null),version}
}
export async function reconciliationStatus(pool:Pool,id:number) {
  return inTransaction(pool,async db=>{
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='8s'")
    return status(await readState(db,id,false))
  })
}
const auditFlags=(s:SyncStatus)=>({reconciled:s.reconciled,policyMode:s.policyMode,commerceMode:s.commerceMode,commerceRevision:s.commerceRevision,policyRevision:s.policyRevision})
export async function syncCourseWaitlist(pool:Pool,id:number,actor:number,raw:unknown,requestId:string) {
  const input=syncInput.parse(raw)
  return inTransaction(pool,async db=>{
    await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='8s'; SELECT set_config('waitlist.command','authorized',true)")
    const state=await readState(db,id,true)
    if (state.course.slug!==input.slug) throw new WaitlistError(409,'slug_mismatch')
    const before=status(state)
    if (!before.eligible) throw new WaitlistError(409,before.blockers[0])
    // Repeats with the original version are safe once all target projections agree.
    const changed=!satisfied(state)
    if (changed&&before.version!==input.expectedVersion) throw new WaitlistError(409,'stale_state')
    let evidenceReference:string|undefined
    if (changed) {
      if (!before.reconciled) {
        if (!state.approved) throw new WaitlistError(409,'evidence_required')
        evidenceReference=state.approved.id
        await reconcileOfferingOnConnection(db,state.approved.manifest)
      }
      await setModeOnConnection(db,id,actor,{mode:'waitlist',expectedRevision:before.policyRevision})
    }
    const after=changed?status(await readState(db,id,true)):before
    await audit(db,actor,id,changed?'offering_waitlist_sync':'offering_waitlist_sync_noop',{
      requestId,before:auditFlags(before),after:auditFlags(after),...(evidenceReference?{evidenceReference}:{}),
    })
    return {ok:true as const,changed,status:after}
  })
}
