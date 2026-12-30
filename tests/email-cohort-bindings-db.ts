/** Explicitly invoked, local-only proof against existing courses in a disposable restore. */
import assert from 'node:assert/strict'
import {networkInterfaces} from 'node:os'
import {randomUUID} from 'node:crypto'
import {readdir} from 'node:fs/promises'
import pg from 'pg'
import {cohortBindingsSQL,cohortTemplateKey} from '../emails/readiness/bindings.ts'
import {readEmailConfig} from '../emails/config.ts'
import {emailProvider} from '../emails/provider.ts'
import {workEmails} from '../emails/worker.ts'

assert.equal(process.env.APP_ENV,'local')
assert.equal(process.env.EMAIL_TRANSPORT,'capture')
assert.equal(process.env.BREVO_API_KEY,undefined)
assert.ok(Object.values(networkInterfaces()).flat().every(a=>!a||a.internal),'outbound network must be blocked')
const socket=process.env.TASK126_SOCKET!,capture=process.env.EMAIL_CAPTURE_DIR!
assert.match(socket,/^\/srv\/codex\/projects\/kod-t126-gate5-work\/tmp\/pgsocket$/)
assert.match(capture,/^\/srv\/codex\/projects\/kod-t126-gate5-work\/tmp\/capture$/)
const db=new pg.Pool({host:socket,database:'task126b',user:'postgres',max:1})
try {
 const {rows:[masa]}=await db.query("SELECT id FROM courses WHERE slug='masa-banishima'")
 const {rows:[chronic]}=await db.query("SELECT id FROM courses WHERE slug='chronic-dehydration'")
 assert.ok(masa&&chronic,'use existing CMS courses only')
 const hash=async()=>(await db.query(`SELECT
  (SELECT md5(jsonb_agg(c ORDER BY id)::text) FROM courses c) courses,
  (SELECT md5(to_jsonb(u)::text) FROM users u WHERE id=4) protected_user,
  (SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t WHERE course_id=$1) confirmation`,[chronic.id])).rows[0]
 const protectedBefore=await hash()
 const legacy=async()=>(await db.query(`SELECT
  (SELECT md5(jsonb_agg(e ORDER BY id)::text) FROM enrollments e) enrollments,
  (SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t) templates,
  (SELECT md5(jsonb_agg(s ORDER BY id)::text) FROM email_sends s) sends`)).rows[0]
 const before=await legacy()
 await db.query(cohortBindingsSQL);await db.query(cohortBindingsSQL)
 assert.deepEqual(await legacy(),before,'migration replay must not mutate any existing rows')
 for(const table of ['email_cohort_enrollments','email_cohort_templates','email_cohort_sends']) {
  assert.equal((await db.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n,0,'no inferred/backfilled bindings')
 }
 console.log('PASS additive migration/replay: existing enrollment/template/send rows unchanged; zero bindings')
 // An incomplete local table must be repaired even though CREATE TABLE IF NOT EXISTS skips it.
 await db.query('ALTER TABLE email_cohort_enrollments DROP CONSTRAINT email_member_enrollment')
 await db.query('ALTER TABLE email_cohort_templates DROP CONSTRAINT email_template_qualified_key')
 await db.query(cohortBindingsSQL)
 await assert.rejects(()=>db.query('INSERT INTO email_cohort_enrollments(enrollment_id,cohort_id,course_id,user_id) VALUES(-1,-1,-1,-1)'),/email_member_enrollment|email_member_cohort/)
 const repaired=await db.query("SELECT conname FROM pg_constraint WHERE conname IN ('email_member_enrollment','email_template_qualified_key')")
 assert.equal(repaired.rows.length,2)
 console.log('PASS incomplete local-table bootstrap repairs missing foreign key and template check')
 const stamp=randomUUID().replaceAll('-','')
 const user=async(label:string)=>(await db.query("INSERT INTO users(email,name,role,test_user) VALUES($1,'Synthetic cohort proof','learner',true) RETURNING id",[`t126b-${stamp}-${label}@example.invalid`])).rows[0].id
 const a=await user('a'),b=await user('b')
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 const cohort=async(course:number,key:string)=>(await db.query("INSERT INTO course_cohorts(course_id,key,label) VALUES($1,$2,'Synthetic cohort proof') RETURNING id",[course,stamp+key])).rows[0].id
 const h1=await cohort(masa.id,'a'),h2=await cohort(masa.id,'b'),other=await cohort(chronic.id,'c')
 const enrollment=async(course:number,user:number)=>(await db.query('INSERT INTO enrollments(course_id,user_id) VALUES($1,$2) RETURNING id',[course,user])).rows[0].id
 const ea=await enrollment(masa.id,a),eb=await enrollment(masa.id,b)
 const member=async(enrollment:number,cohort:number,course:number,user:number)=>db.query('INSERT INTO email_cohort_enrollments(enrollment_id,cohort_id,course_id,user_id) VALUES($1,$2,$3,$4)',[enrollment,cohort,course,user])
 await member(ea,h1,masa.id,a);await member(ea,h2,masa.id,a);await member(eb,h2,masa.id,b)
 await assert.rejects(()=>member(eb,h1,masa.id,a),/email_member_enrollment/)
 await assert.rejects(()=>member(eb,other,masa.id,b),/email_member_cohort/)
 console.log('PASS explicit membership: recurring learner in two cohorts; wrong course/learner rejected')
 const template=async(h:number,key='welcome')=>{
  const physical=cohortTemplateKey(h,key)
  const {rows:[t]}=await db.query("INSERT INTO course_emails(course_id,key,title,subject,body,trigger,status) VALUES($1,$2,'Synthetic identity proof','Synthetic subject','Synthetic proof only','enrollment','draft') RETURNING id",[masa.id,physical])
  await db.query('INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES($1,$2,$3,$4,$5)',[t.id,h,masa.id,key,physical])
  return t.id
 }
 const t1=await template(h1),t2=await template(h2)
 assert.notEqual(t1,t2)
 const extra=await db.query("INSERT INTO course_emails(course_id,key,title,subject,body,trigger,status) VALUES($1,$2,'Synthetic legacy proof','Synthetic','Synthetic','enrollment','draft') RETURNING id",[masa.id,'legacy-'+stamp])
 await assert.rejects(()=>db.query('INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES($1,$2,$3,$4,$5)',[extra.rows[0].id,h1,masa.id,'legacy','legacy-'+stamp]),/email_template_qualified_key/)
 await assert.rejects(()=>db.query('UPDATE course_emails SET key=$2 WHERE id=$1',[t1,'rebound-'+stamp]),/email_template_record/)
 await assert.rejects(()=>db.query('INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES($1,$2,$3,$4,$5)',[t1,h2,masa.id,'welcome',cohortTemplateKey(h2,'welcome')]),/unique|email_template_record/)
 console.log('PASS separate cohort template identity; unqualified legacy key and rebinding rejected')
 const send=async(t:number,user:number)=>(await db.query("INSERT INTO email_sends(course_email_id,user_id,course_id,status) VALUES($1,$2,$3,'failed') RETURNING id",[t,user,masa.id])).rows[0].id
 const s1=await send(t1,a),s2=await send(t2,a),cross=await send(t1,b)
 const bind=async(s:number,t:number,e:number,h:number,u:number)=>db.query('INSERT INTO email_cohort_sends(send_id,template_id,enrollment_id,cohort_id,course_id,user_id) VALUES($1,$2,$3,$4,$5,$6)',[s,t,e,h,masa.id,u])
 await bind(s1,t1,ea,h1,a);await bind(s2,t2,ea,h2,a)
 await assert.rejects(()=>bind(cross,t1,eb,h1,b),/email_send_member/)
 await assert.rejects(()=>bind(cross,t1,eb,h2,b),/email_send_template/)
 await assert.rejects(()=>bind(cross,t2,eb,h2,b),/email_send_record/)
 await assert.rejects(()=>send(t1,a),/courseEmail_user_idx/)
 console.log('PASS send isolation: same learner/two cohorts allowed; wrong member/template/cohort and duplicate rejected')
 for(const table of ['email_cohort_enrollments','email_cohort_templates','email_cohort_sends']) {
  await assert.rejects(()=>db.query(`UPDATE ${table} SET cohort_id=cohort_id`),/immutable and retained/)
  await assert.rejects(()=>db.query(`DELETE FROM ${table}`),/immutable and retained/)
  await assert.rejects(()=>db.query(`TRUNCATE ${table} CASCADE`),/immutable and retained/)
 }
 // No approval surface or new runtime write grant. SELECT inheritance is checked independently.
 await db.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='task126b_reader') THEN CREATE ROLE task126b_reader NOLOGIN; END IF; END $$")
 await db.query('GRANT SELECT ON course_cohorts TO task126b_reader')
 await db.query(cohortBindingsSQL)
 const reader=await db.connect()
 await reader.query('SET ROLE task126b_reader')
 try {
  for(const table of ['email_cohort_enrollments','email_cohort_templates','email_cohort_sends']) {
   await reader.query(`SELECT * FROM ${table}`)
   assert.equal((await reader.query("SELECT has_table_privilege(current_user,$1,'INSERT') allowed",[table])).rows[0].allowed,false)
   await assert.rejects(()=>reader.query(`DELETE FROM ${table}`),/permission denied/)
  }
 } finally {await reader.query('RESET ROLE');reader.release()}
 console.log('PASS immutable retained bindings; restricted reader cannot mutate')
 const oldSends=(await db.query('SELECT jsonb_agg(s ORDER BY id) rows FROM email_sends s')).rows[0].rows
 const config=readEmailConfig()
 assert.equal(config.enabled,true,'prove #101 production-like emergency switch is insufficient for Masa')
 const provider=emailProvider(config)
 assert.equal(provider.name,'capture')
 await workEmails(db,config,provider);await workEmails(db,config,provider)
 assert.deepEqual((await db.query('SELECT jsonb_agg(s ORDER BY id) rows FROM email_sends s')).rows[0].rows,oldSends,'Masa failed work is never retried or rewritten')
 assert.equal((await readdir(capture)).length,0,'zero provider captures')
 assert.deepEqual(await hash(),protectedBefore,'existing CMS courses, user 4 and #101 template unchanged')
 console.log('PASS two worker runs: no Masa candidates, retry mutations or capture; all existing CMS courses and #101 unchanged')
 console.log('PASS existing CMS course IDs',JSON.stringify({masa:masa.id,chronic:chronic.id}))
} finally {await db.end()}
