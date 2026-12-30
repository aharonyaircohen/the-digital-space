import {z} from 'zod'
import {inTransaction, type Pool} from '../../database/transaction.ts'
import {cohortTemplateKey} from './bindings.ts'
import {eligible} from '../worker.ts'
import {contentProblems} from '../render.ts'

export const masaCommand = z.discriminatedUnion('action', [
  z.object({action:z.literal('approve')}).strict(),
  z.object({action:z.literal('revoke')}).strict(),
  z.object({action:z.literal('draft'), key:z.string().regex(/^[a-z][a-z0-9-]{0,29}$/),
    subject:z.string().min(1).max(200), body:z.string().min(1).max(5000),
    trigger:z.enum(['enrollment','scheduled']), offsetHours:z.number().int().min(-2160).max(8760),
    windowHours:z.number().int().min(1).max(168), requiresLesson:z.number().int().positive().optional(),
  }).strict(),
])
export async function masaDryRun(pool:Pool, cohort:number) {
  const {rows:[h]}=await pool.query(`SELECT h.*,masa_email_cutoff(h.id) AS cutoff FROM course_cohorts h JOIN courses c ON c.id=h.course_id WHERE h.id=$1 AND c.slug='masa-banishima'`,[cohort])
  if(!h) throw new Error('Invalid Masa cohort')
  const {rows:templates}=await pool.query(`SELECT t.id,t.key,t.send_until,b.logical_key FROM course_emails t JOIN email_cohort_templates b ON b.template_id=t.id WHERE b.cohort_id=$1 ORDER BY t.id`,[cohort])
  const counts=[]
  for(const t of templates) {
    // Prospective readiness: show eligibility before approval; all other worker gates apply.
    const prospective=eligible.replace('e.user_id=$2', '($2::integer IS NULL OR e.user_id=$2)').replace('masa_email_ready(t.id,u.id,NULL)','masa_email_identity(t.id,u.id,NULL)')
    const {rows:[row]}=await pool.query(`SELECT
      (SELECT count(*)::int ${prospective} AND NOT EXISTS(SELECT 1 FROM email_sends s WHERE s.course_email_id=t.id AND s.user_id=u.id AND (s.status<>'failed' OR s.attempts>=3 OR s.next_attempt_at>now() OR NOT masa_email_identity(t.id,u.id,s.id)))) AS due,
      (SELECT count(*)::int FROM enrollments WHERE course_id=$7) AS total`,[t.id,null,null,h.cutoff,'masa-banishima',t.key,h.course_id])
    const expired=t.send_until && +new Date(t.send_until)<=Date.now()?row.total:0
    counts.push({type:t.logical_key,due:row.due,blocked:row.total-row.due-expired,expired})
  }
  const {rows:approvals}=await pool.query('SELECT approved_by_id,approved_at,approved_starts_at,invalidated_at FROM cohort_email_readiness WHERE cohort_id=$1 ORDER BY id DESC',[cohort])
  const {rows:audit}=await pool.query("SELECT actor_id,kind,occurred_at FROM waitlist_command_audit WHERE course_id=$1 AND details->>'cohortId'=$2 ORDER BY id DESC LIMIT 20",[h.course_id,String(cohort)])
  return {cohort:h,counts,approvals,audit}
}
export async function masaOperate(pool:Pool,cohort:number,actor:number,raw:unknown) {
 const command=masaCommand.parse(raw)
 return inTransaction(pool,async db=>{
  let {rows:[h]}=await db.query(`SELECT h.*,c.schedule_starts_at FROM course_cohorts h JOIN courses c ON c.id=h.course_id WHERE h.id=$1 AND c.slug='masa-banishima'`,[cohort])
  if(!h)throw new Error('Invalid Masa cohort')
  await db.query('SELECT pg_advisory_xact_lock(2026123015,$1)',[h.course_id])
  ;({rows:[h]}=await db.query(`SELECT h.*,c.schedule_starts_at FROM course_cohorts h JOIN courses c ON c.id=h.course_id WHERE h.id=$1 AND c.slug='masa-banishima'`,[cohort]))
  if(!h)throw new Error('Invalid Masa cohort')
  const {rows:[admin]}=await db.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled",[actor])
  if(!admin)throw new Error('Active admin required')
  if(command.action==='approve') {
   await db.query("SELECT set_config('waitlist.command','authorized',true)")
   await db.query(`WITH instant AS MATERIALIZED(SELECT clock_timestamp() AS at), cutoff AS (
    INSERT INTO waitlist_command_audit(course_id,actor_id,kind,details,occurred_at)
    SELECT $1,$2,'masa_email_cutoff',jsonb_build_object('cohortId',$3::integer),at FROM instant
    WHERE NOT EXISTS(SELECT 1 FROM waitlist_command_audit WHERE kind='masa_email_cutoff' AND (details->>'cohortId')::integer=$3)
    RETURNING occurred_at)
    INSERT INTO cohort_email_readiness(cohort_id,course_id,approved_by_id,approved_at,approved_starts_at)
    SELECT $3,$1,$2,at,$4 FROM instant`,[h.course_id,actor,cohort,h.starts_at])
  } else if(command.action==='revoke') {
   await db.query('UPDATE cohort_email_readiness SET invalidated_at=clock_timestamp() WHERE cohort_id=$1 AND invalidated_at IS NULL',[cohort])
  } else {
   if(!h.starts_at || +new Date(h.starts_at)!==+new Date(h.schedule_starts_at) || +new Date(h.starts_at)<Date.UTC(2027,0,1))throw new Error('Matching new cohort dates required')
   if(contentProblems(command).length)throw new Error('Complete source copy required')
   if(command.requiresLesson && !(await db.query('SELECT 1 FROM lessons WHERE id=$1 AND course_id=$2',[command.requiresLesson,h.course_id])).rows.length)throw new Error('Lesson must belong to cohort course')
   const start=new Date(+new Date(h.starts_at)+command.offsetHours*3600000),end=new Date(+start+command.windowHours*3600000)
   if(+start<Date.UTC(2027,0,1))throw new Error('December schedules are forbidden')
   const key=cohortTemplateKey(cohort,command.key)
   const {rows:[t]}=await db.query(`INSERT INTO course_emails(course_id,key,title,status,trigger,send_at,send_until,not_before,subject,body,requires_lesson_id)
    VALUES($1,$2,$2,'draft',$3,$4,$5,masa_email_installed(),$6,$7,$8) RETURNING id`,[h.course_id,key,command.trigger,start,end,command.subject,command.body,command.requiresLesson??null])
   await db.query('INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES($1,$2,$3,$4,$5)',[t.id,cohort,h.course_id,command.key,key])
  }
  await db.query("SELECT set_config('waitlist.command','authorized',true)")
  await db.query('INSERT INTO waitlist_command_audit(course_id,actor_id,kind,details) VALUES($1,$2,$3,$4)',[h.course_id,actor,'masa_email_'+command.action,JSON.stringify({cohortId:cohort,...(command.action==='draft'?{key:command.key}:{})})])
  return {ok:true}
 })
}
