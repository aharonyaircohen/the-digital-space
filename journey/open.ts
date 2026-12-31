import type {Pool} from '../database/transaction.ts'
import {transaction,journal,courseReadiness,replay} from '../conversion/store.ts'
import {fail} from '../conversion/policy.ts'
import {currentEligibility} from '../conversion/store.ts'
import {masaJourneyEnabled} from './policy.ts'
import {readGrowMakeConfig} from '../offering/grow-make-config.ts'

/** Manual Admin command. No email, provider call or automatic conversion launch.
 * Existing reviewed price, policies and cohort are prerequisites, never inferred. */
export async function openMasaJourney(pool:Pool,actor:number,courseId:number,input:{commandId:string;expectedRevision:number;cohortId:number;startsAt:string;endsAt:string;publishReviewedCourse?:boolean}) {
 if(!masaJourneyEnabled())return fail('journey_disabled',503)
 const config=readGrowMakeConfig()
 if(!config?.creationEnabled)return fail('grow_make_not_ready')
 return transaction(pool,async db=>{
  const {rows:[admin]}=await db.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled",[actor])
  if(!admin)return fail('admin_required',403)
  const {rows:[course]}=await db.query("SELECT id,commerce_price_minor,commerce_currency FROM courses WHERE slug='masa-banishima'")
  if(!course||course.id!==courseId)return fail('course_unavailable')
  const old=await replay(db,input.commandId,actor,course.id,input);if(old)return old
  // Same lock as conversion commands. Course/cohort changes share the readiness lock.
  await db.query('SELECT pg_advisory_xact_lock(734852,$1)',[course.id])
  const {rows:[offering]}=await db.query('SELECT * FROM registration_offerings WHERE course_id=$1 FOR UPDATE',[course.id])
  if(Number(offering?.revision??0)!==input.expectedRevision)return fail('stale_revision')
  if(offering&&!['draft','closed','archived'].includes(offering.state))return fail('close_before_editing')
  await db.query('SELECT pg_advisory_xact_lock(2026123015,$1)',[course.id])
  const {rows:[lockedCourse]}=await db.query('SELECT commerce_price_minor,commerce_currency,state,schedule_starts_at,schedule_ends_at,schedule_dates_announced FROM courses WHERE id=$1 FOR UPDATE',[course.id])
  if(lockedCourse.commerce_price_minor!=36000||lockedCourse.commerce_currency!=='ILS')return fail('reviewed_grow_make_price_required')
  if(!Number.isFinite(Date.parse(input.startsAt))||!Number.isFinite(Date.parse(input.endsAt))||Date.parse(input.startsAt)<=Date.now()||Date.parse(input.endsAt)<=Date.parse(input.startsAt))return fail('invalid_dates',422)
  const {rows:[cohort]}=await db.query('SELECT id,delivery_type,starts_at FROM course_cohorts WHERE id=$1 AND course_id=$2 FOR UPDATE',[input.cohortId,course.id])
  if(!cohort)return fail('invalid_cohort',422)
  const {rows:[policy]}=await db.query('SELECT mode FROM course_registration_policies WHERE course_id=$1 FOR UPDATE',[course.id])
  const restore={courseState:lockedCourse.state,startsAt:lockedCourse.schedule_starts_at,endsAt:lockedCourse.schedule_ends_at,datesAnnounced:lockedCourse.schedule_dates_announced,cohortId:cohort.id,cohortStartsAt:cohort.starts_at,mode:policy?.mode??'closed'}
  // Changing dates invalidates prior readiness approval; #126 must approve the new date.
  await db.query('UPDATE courses SET schedule_starts_at=$2,schedule_ends_at=$3,schedule_dates_announced=true,updated_at=now() WHERE id=$1',[course.id,input.startsAt,input.endsAt])
  await db.query('UPDATE course_cohorts SET starts_at=$2,updated_at=now() WHERE id=$1',[cohort.id,input.startsAt])
  await courseReadiness(db,course.id,undefined,true)
  if(input.publishReviewedCourse)await db.query("UPDATE courses SET state='published',updated_at=now() WHERE id=$1",[course.id])
  const {rows:[o]}=await db.query(`INSERT INTO registration_offerings(course_id,cohort_id,delivery_type,state,priority,starts_at,expires_at)
   VALUES($1,$2,$3,'priority_open',true,date_trunc('milliseconds',now()),date_trunc('milliseconds',now())+interval '48 hours')
   ON CONFLICT(course_id) DO UPDATE SET cohort_id=$2,delivery_type=$3,state='priority_open',priority=true,capacity=NULL,
   starts_at=date_trunc('milliseconds',now()),expires_at=date_trunc('milliseconds',now())+interval '48 hours',revision=registration_offerings.revision+1,opening_revision=registration_offerings.opening_revision+1,updated_at=now() RETURNING *`,[course.id,cohort.id,cohort.delivery_type])
  const {rows:entries}=await db.query("SELECT id FROM course_waitlist_entries WHERE course_id=$1 AND status IN ('waiting','notified') AND email_normalized IS NOT NULL AND converted_at IS NULL AND unsubscribed_at IS NULL ORDER BY id FOR UPDATE",[course.id])
  let invitations=0
  for(const entry of entries){
   if(!await currentEligibility(db,entry.id))continue
   await db.query("INSERT INTO waitlist_invitations(entry_id,offering_id,opening_revision,expires_at,status) VALUES($1,$2,$3,$4,'active')",[entry.id,o.id,o.opening_revision,o.expires_at]);invitations++
  }
  await db.query("INSERT INTO course_registration_policies(course_id,mode) VALUES($1,'closed') ON CONFLICT(course_id) DO UPDATE SET mode='closed',revision=course_registration_policies.revision+1,updated_at=now()",[course.id])
  const result={courseId:course.id,revision:o.revision,invitations,startsAt:input.startsAt,expiresAt:o.expires_at,link:'/courses/masa-banishima/consent'}
  await journal(db,o.id,'journey_open',String(actor),{courseId:course.id,restore,openingRevision:o.opening_revision,inputDigest:(await import('../conversion/templates.ts')).snapshotDigest(input),result},input.commandId)
  return result
 })
}
