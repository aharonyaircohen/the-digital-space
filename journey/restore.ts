import type {Pool} from '../database/transaction.ts'
import {transaction,journal,replay} from '../conversion/store.ts'
import {fail} from '../conversion/policy.ts'
import {journeyCaptureDirectory} from './capture.ts'
/** Staging-only compensating command. No rows/evidence or entitlements deleted. */
export async function restoreMasaJourney(pool:Pool,actor:number,courseId:number,input:{commandId:string;expectedRevision:number}) {
 if(!journeyCaptureDirectory())return fail('staging_capture_required',403)
 return transaction(pool,async db=>{
  const {rows:[admin]}=await db.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled",[actor])
  if(!admin)return fail('admin_required',403)
  const old=await replay(db,input.commandId,actor,courseId,input);if(old)return old
  await db.query('SELECT pg_advisory_xact_lock(734852,$1)',[courseId])
  const {rows:[o]}=await db.query("SELECT o.* FROM registration_offerings o JOIN courses c ON c.id=o.course_id WHERE o.course_id=$1 AND c.slug='masa-banishima' FOR UPDATE OF o",[courseId])
  if(!o||Number(o.revision)!==input.expectedRevision)return fail('stale_revision')
  const {rows:[event]}=await db.query("SELECT details FROM conversion_journal WHERE offering_id=$1 AND kind='journey_open' AND details->>'openingRevision'=$2 ORDER BY id DESC LIMIT 1",[o.id,String(o.opening_revision)])
  const snapshot=event?.details.restore
  if(!snapshot)return fail('restore_snapshot_required')
  await db.query('SELECT pg_advisory_xact_lock(2026123015,$1)',[courseId])
  await db.query("UPDATE registration_offerings SET state='archived',revision=revision+1,updated_at=now() WHERE id=$1",[o.id])
  await db.query("UPDATE waitlist_invitations SET status='cancelled',updated_at=now() WHERE offering_id=$1 AND status IN ('prepared','active','redeeming')",[o.id])
  await db.query("UPDATE conversion_dispatches SET status='cancelled',updated_at=now() WHERE offering_id=$1 AND status<>'cancelled'",[o.id])
  await db.query('UPDATE cohort_email_readiness SET invalidated_at=clock_timestamp() WHERE cohort_id=$1 AND invalidated_at IS NULL',[snapshot.cohortId])
  await db.query('UPDATE courses SET state=$2,schedule_starts_at=$3,schedule_ends_at=$4,schedule_dates_announced=$5,updated_at=now() WHERE id=$1',[courseId,snapshot.courseState,snapshot.startsAt,snapshot.endsAt,snapshot.datesAnnounced])
  await db.query('UPDATE course_cohorts SET starts_at=$2,updated_at=now() WHERE id=$1 AND course_id=$3',[snapshot.cohortId,snapshot.cohortStartsAt,courseId])
  await db.query('UPDATE course_registration_policies SET mode=$2,revision=revision+1,updated_at=now() WHERE course_id=$1',[courseId,snapshot.mode])
  const result={courseId,restored:true}
  await journal(db,o.id,'journey_restore',String(actor),{courseId,inputDigest:(await import('../conversion/templates.ts')).snapshotDigest(input),result},input.commandId)
  return result
 })
}
