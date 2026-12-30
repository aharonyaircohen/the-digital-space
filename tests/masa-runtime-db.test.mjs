import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import {provisionRuntime,runtimeRole} from '../deployment/staging-conversion-runtime.mjs'
import {assertConversionRuntime} from '../conversion/runtime-role.ts'
import {assertRestrictedRuntime} from '../cms/runtime-role.ts'
import {masaPaymentStatus} from '../journey/status.ts'
const socket=process.env.T135_SOCKET
test('restored disposable Staging: provision restricted role and classify actual stored payment states',{skip:!socket},async()=>{
 assert.match(socket,/^\/srv\/codex\/projects\/kod-t135-[a-z0-9-]+-work\/tmp\/pgsocket$/)
 const owner=new pg.Pool({host:socket,database:'task135',user:'postgres'})
 const runtime=new pg.Pool({host:socket,database:'task135',user:runtimeRole})
 const old=process.env.ENFORCE_RESTRICTED_DB_ROLE
 try{
  await provisionRuntime(owner,'synthetic-runtime-password-at-least-32-characters')
  await provisionRuntime(owner,'synthetic-runtime-password-at-least-32-characters')
  await assertConversionRuntime(runtime)
  process.env.ENFORCE_RESTRICTED_DB_ROLE='true';await assertRestrictedRuntime(runtime)
  for(const sql of ["UPDATE conversion_journal SET kind='forged'",'DELETE FROM conversion_journal','TRUNCATE conversion_journal','ALTER TABLE conversion_journal DISABLE TRIGGER ALL','CREATE TABLE public.forbidden_runtime(id integer)',"INSERT INTO cms_lifecycle_audit DEFAULT VALUES",'UPDATE article_media_bytes SET id=id'])await assert.rejects(()=>runtime.query(sql))
  const {rows:[learner]}=await runtime.query("SELECT id FROM users WHERE email='journey-invited@example.com'")
  assert.ok(learner,'run masa-journey-db.ts on the disposable restore first')
  const user={id:learner.id,role:'learner'}
  assert.equal((await masaPaymentStatus(runtime,user)).state,'paid')
  // Every mutation below targets this run's synthetic participant and rolls back.
  const db=await owner.connect()
  try{
   await db.query('BEGIN')
   // Shadow only this run's synthetic rows in transaction-local temp tables.
   // Immutable production evidence and its guards are never altered/disabled.
   for(const table of ['courses','checkout_intents','payments','enrollments','conversion_checkouts','waitlist_invitations','registration_offerings']) {
    const filter=table==='courses'?"slug='masa-banishima'":['checkout_intents','conversion_checkouts','waitlist_invitations'].includes(table)?'learner_id='+user.id:['payments','enrollments'].includes(table)?'user_id='+user.id:'course_id=8'
    await db.query(`CREATE TEMP TABLE ${table} ON COMMIT DROP AS SELECT * FROM public.${table} WHERE ${filter}`)
   }
   // Retain only the synthetic accepted receipt as return authority in this transaction.
   await db.query("UPDATE payments SET grow_make_review_reason=NULL WHERE user_id=$1 AND transaction_id='synthetic-journey-transaction'",[user.id])
   await db.query("UPDATE payments SET refunded_at=now() WHERE user_id=$1",[user.id])
   assert.equal((await masaPaymentStatus(db,user)).state,'review','stored refund with active access is terminal review, never pending')
   await db.query("UPDATE enrollments SET revoked_at=now() WHERE user_id=$1",[user.id])
   assert.equal((await masaPaymentStatus(db,user)).state,'review','stored refund with revoked access is terminal review')
   await db.query("UPDATE payments SET refunded_at=NULL WHERE user_id=$1",[user.id])
   await db.query("UPDATE enrollments SET revoked_at=now() WHERE user_id=$1",[user.id])
   assert.notEqual((await masaPaymentStatus(db,user)).state,'paid','revoked access never displays paid')
   await db.query("UPDATE enrollments SET revoked_at=NULL WHERE user_id=$1",[user.id])
   await db.query("UPDATE payments SET approval_outcome='pending' WHERE user_id=$1",[user.id])
   assert.equal((await masaPaymentStatus(db,user)).state,'pending','no Make A confirmation yet')
   await db.query("UPDATE payments SET grow_make_review_reason='amount_mismatch' WHERE transaction_id='synthetic-journey-transaction'")
   assert.equal((await masaPaymentStatus(db,user)).state,'review')
   await db.query("UPDATE payments SET grow_make_review_reason=NULL WHERE transaction_id='synthetic-journey-transaction'")
   await db.query("UPDATE checkout_intents SET status='review' WHERE learner_id=$1",[user.id])
   assert.equal((await masaPaymentStatus(db,user)).state,'review','link-creation review is retained')
   await db.query("UPDATE checkout_intents SET status='created',payment_id=NULL,expires_at=now()-interval '1 second' WHERE learner_id=$1",[user.id])
   await db.query("UPDATE payments SET paid_at=NULL WHERE user_id=$1",[user.id])
   assert.equal((await masaPaymentStatus(db,user)).state,'failed')
   await db.query("UPDATE checkout_intents SET expires_at=now()+interval '1 hour' WHERE learner_id=$1",[user.id])
   await db.query("UPDATE waitlist_invitations SET status='cancelled' WHERE learner_id=$1",[user.id])
   assert.equal((await masaPaymentStatus(db,user)).state,'failed')
   assert.equal((await masaPaymentStatus(db,{id:99999999,role:'learner'})).state,'pending','unrelated identity sees no order')
  }finally{await db.query('ROLLBACK');db.release()}
  console.log('PASS restricted role provision/restart, CMS/conversion guards, DDL/evidence denial; paid/pending/review/failed, cancellation, expiry, revoked access, identity scope')
 }finally{if(old===undefined)delete process.env.ENFORCE_RESTRICTED_DB_ROLE;else process.env.ENFORCE_RESTRICTED_DB_ROLE=old;await runtime.end();await owner.end()}
})
