/** Invoke in an outbound-blocked namespace, against this task's empty disposable local DB only. */
import assert from 'node:assert/strict'
import {networkInterfaces} from 'node:os'
import {getPayload} from 'payload'
import config from '../payload.config'
assert.equal(process.env.APP_ENV,'local')
assert.equal(process.env.EMAIL_TRANSPORT,'capture')
assert.equal(process.env.BREVO_API_KEY,undefined)
assert.equal(new URL(process.env.DATABASE_URL!).pathname,'/task126local')
assert.ok(Object.values(networkInterfaces()).flat().every(a=>!a||a.internal))
const payload=await getPayload({config})
try {
 const db=payload.db.pool
 const reject=(query:string,code:string)=>assert.rejects(()=>db.query(query),(error:unknown)=>(error as {code:string}).code===code)
 const expected=['email_member_enrollment','email_member_cohort','email_template_record','email_template_cohort','email_template_logical_key','email_template_qualified_key','email_send_record','email_send_member','email_send_template']
 const {rows}=await db.query<{conname:string}>('SELECT conname FROM pg_constraint WHERE conname=ANY($1::text[])',[expected])
 assert.deepEqual(rows.map(r=>r.conname).sort(),expected.sort())
 await reject('INSERT INTO email_cohort_enrollments(enrollment_id,cohort_id,course_id,user_id) VALUES(-1,-1,-1,-1)','23503')
 await reject("INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES(-1,1,-1,'welcome','welcome')",'23514')
 await reject("INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES(-1,1,-1,'Welcome','cohort-1-Welcome')",'23514')
 await reject("INSERT INTO email_cohort_templates(template_id,cohort_id,course_id,logical_key,template_key) VALUES(-1,1,-1,'welcome','cohort-1-welcome')",'23503')
 await reject('INSERT INTO email_cohort_sends(send_id,template_id,enrollment_id,cohort_id,course_id,user_id) VALUES(-1,-1,-1,-1,-1,-1)','23503')
 assert.equal((await db.query('SELECT count(*)::int n FROM courses')).rows[0].n,0,'no demo courses')
 console.log('PASS actual fresh/repeated Payload local push + onInit: all identity constraints retained; invalid bindings/legacy keys rejected; no demo courses')
} finally {await payload.destroy()}
