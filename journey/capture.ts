import {activeSuppressionSql} from '../emails/suppression.ts'
import {noSimulationEnrollmentSql} from '../emails/simulation-exclusion.ts'
import {randomUUID,createHash} from 'node:crypto'
import {mkdir,open,readFile,readdir,link,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import type {Pool} from '../database/transaction.ts'
import {inTransaction} from '../database/transaction.ts'
import {conversionCohortReady} from '../emails/readiness/store.ts'
import {readCaptureConfig} from '../emails/capture.ts'
import {currentEligibility} from '../conversion/store.ts'
import {masaJourneyEnabled} from './policy.ts'
import {appEnvironment} from '../staging/environment.ts'

export function journeyCaptureDirectory() {
 if(!masaJourneyEnabled() || appEnvironment()!=='staging' || process.env.EMAIL_SENDING_ENABLED!=='false')return null
 const capture=readCaptureConfig()
 return capture?join(capture.directory,'masa-journey'):null
}
export const syntheticEmail=(email:string)=>/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@example\.com$/.test(email)
function escape(value:string){return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))}
/** Test-only durable capture, never a provider. Exclusive file name makes retries idempotent.
 * Readiness holds the same transaction lock used by revoke/date edits. Pre-registration
 * predates approval by design: the enrollment-only #126 cutoff does not apply here. */
export async function captureJourneyEmails(pool:Pool,courseId:number,kind:'opening'|'confirmation',paymentId?:number):Promise<{captured:number;disabled?:boolean;blocked?:string}> {
 const directory=journeyCaptureDirectory();if(!directory)return {captured:0,disabled:true}
 return inTransaction(pool,async db=>{
  await db.query('SELECT pg_advisory_xact_lock(2026123015,$1)',[courseId])
  const {rows:[o]}=await db.query(`SELECT o.*,c.title,c.schedule_starts_at,c.schedule_time_zone FROM registration_offerings o JOIN courses c ON c.id=o.course_id WHERE c.id=$1 AND c.slug='masa-banishima'`,[courseId])
  if(!o || !await conversionCohortReady(db,courseId,o.cohort_id))return {captured:0,blocked:'readiness'}
  const recipients=kind==='opening'?(await db.query(`SELECT e.id,e.email_normalized email FROM waitlist_invitations i JOIN course_waitlist_entries e ON e.id=i.entry_id
   WHERE i.offering_id=$1 AND i.opening_revision=$2 AND i.status='active' AND i.expires_at>clock_timestamp() AND e.converted_at IS NULL AND e.unsubscribed_at IS NULL`,[o.id,o.opening_revision])).rows:
   (await db.query(`SELECT p.id,u.email FROM payments p JOIN users u ON u.id=p.user_id AND u.role='learner' AND NOT u.disabled
    JOIN enrollments e ON e.user_id=u.id AND e.course_id=p.course_id AND e.revoked_at IS NULL
    WHERE ($1::integer IS NULL OR p.id=$1) AND p.course_id=$2 AND p.provider='grow_make' AND p.paid_at IS NOT NULL AND p.approval_outcome='approved'
    AND EXISTS(SELECT 1 FROM conversion_checkouts cc WHERE cc.id=p.conversion_checkout_id AND cc.offering_id=$3 AND cc.opening_revision=$4 AND cc.status='settled')
    AND p.outcome IN ('enrolled','already_enrolled') AND ${activeSuppressionSql('u.email')} AND ${noSimulationEnrollmentSql('p.course_id','p.user_id')}
    AND NOT EXISTS(SELECT 1 FROM course_waitlist_entries w WHERE w.course_id=p.course_id AND w.email_normalized=u.email AND w.unsubscribed_at IS NOT NULL)`,[paymentId??null,courseId,o.id,o.opening_revision])).rows
  await mkdir(directory,{recursive:true,mode:0o700})
  let captured=0
  for(const recipient of recipients){
   if(!syntheticEmail(recipient.email))continue
   if(kind==='opening'&&!await currentEligibility(db,recipient.id))continue
   const link=new URL(kind==='opening'?'/courses/masa-banishima/consent':'/learn/'+courseId,process.env.SERVER_URL).href
   const date=new Intl.DateTimeFormat('en-GB',{timeZone:o.schedule_time_zone||'Asia/Jerusalem',dateStyle:'full',timeStyle:'short'}).format(o.schedule_starts_at)
   const subject='TEST — '+(kind==='opening'?'Course date and payment invitation':'Payment confirmation')
   const text=['TEST — unapproved copy',o.title,date,o.schedule_time_zone||'Asia/Jerusalem',link].join('\n')
   const html='<p>'+escape(text).replaceAll('\n','<br>')+'</p><p><a href="'+escape(link)+'">TEST — Continue</a></p>'
   // Opening identity follows its revision; payment identity never does. Historical
   // payments from other openings are excluded above, rather than relabeled with new dates.
   const identity=kind==='opening'?[kind,o.id,o.opening_revision,recipient.id]:[kind,recipient.id]
   const key=createHash('sha256').update(identity.join(':')).digest('hex')
   if(await publishJourneyCapture(directory,key,{kind,to:recipient.email,subject,text,html,capturedAt:new Date().toISOString()}))captured++
  }
  return {captured}
 })
}
export async function journeyCaptures() {
 const directory=journeyCaptureDirectory();if(!directory)return []
 let names:string[];try{names=await readdir(directory)}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error}
 const records=await Promise.all(names.filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).slice(-200).map(async name=>{try{return JSON.parse(await readFile(join(directory,name),'utf8'))}catch{return null}}))
 return records.filter(record=>record!==null)
}

/** Publish complete bytes atomically and exclusively. Failed/interrupted temporary
 * attempts are invisible to the viewer and cannot poison a later retry. */
export async function publishJourneyCapture(directory:string,key:string,record:unknown,io={open,link,unlink}) {
 const temporary=join(directory,'.'+key+'-'+randomUUID()+'.tmp')
 const file=await io.open(temporary,'wx',0o600)
 try {
  try{await file.writeFile(JSON.stringify(record))}finally{await file.close()}
  try{await io.link(temporary,join(directory,key+'.json'));return true}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')return false;throw error}
 }finally{await io.unlink(temporary)}
}
