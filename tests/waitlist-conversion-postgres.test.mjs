import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import pg from 'pg'
import {execute,preview,prepareBatch,approveBatch as launchBatch,transaction} from '../conversion/store.ts'
import {claimCheckout,reconcileCheckout,settleCheckout} from '../conversion/checkout.ts'
import {applyOptOut} from '../conversion/opt-out.ts'
import {manualAcknowledgment,priorityDuration} from '../conversion/policy.ts'
const synthetic={name:'synthetic',noNetwork:true,dryRun:false,async send(){return {ok:false,code:'synthetic_rejected',outcome:'rejected'}}}
const approveBatch=(...args)=>launchBatch(...args,synthetic)
const connectionString=process.env.CONVERSION_PROOF_DATABASE_URL
// Deliberately opt-in: never uses an ambient application DATABASE_URL.
test('isolated PostgreSQL conversion transactions and concurrency', {skip:!connectionString},async t=>{
 const url=new URL(connectionString);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55479');assert.equal(url.pathname,'/conversion_proof')
 const pool=new pg.Pool({connectionString,max:8})
 process.env.APP_ENV='local';process.env.PAYLOAD_SECRET='local-synthetic-32-character-secret';process.env.WAITLIST_CONVERSION_ENABLED='true';process.env.EMAIL_SENDING_ENABLED='false';process.env.WAITLIST_ORIGIN='http://127.0.0.1:8899';process.env.WAITLIST_EXCLUDED_EMAILS='excluded@example.invalid';process.env.WAITLIST_CONVERSION_CONSENT_VERSIONS='approved-opening-reminder-v1'
 const source=readFileSync(new URL('../conversion/schema.sql',import.meta.url),'utf8')
 const waitlist=readFileSync(new URL('../waitlist/schema.sql',import.meta.url),'utf8')
 try {
 const schema='proof_'+Date.now();await pool.query('CREATE SCHEMA '+schema);await pool.end()
 const isolatedPool=new pg.Pool({connectionString,max:8,options:'-c search_path='+schema+',public'});Object.assign(pool,{query:isolatedPool.query.bind(isolatedPool),connect:isolatedPool.connect.bind(isolatedPool),end:isolatedPool.end.bind(isolatedPool)})
 await pool.query(`CREATE TABLE courses(id serial PRIMARY KEY,title varchar,slug varchar,archived_at timestamptz,registration_paused boolean,landing_enabled boolean,landing_published boolean,landing_consent_revision varchar,commerce_price_minor integer,commerce_currency varchar,commerce_grow_page_url varchar,commerce_grow_page_id varchar,commerce_registration_mode varchar,commerce_reconciled boolean,commerce_verification_policy varchar,interest_form_open boolean,updated_at timestamptz DEFAULT now());
 CREATE TABLE users(id serial PRIMARY KEY,email varchar,role varchar,disabled boolean DEFAULT false,google_subject varchar);
 CREATE TABLE enrollments(id serial PRIMARY KEY,user_id integer REFERENCES users(id),course_id integer REFERENCES courses(id),revoked_at timestamptz);
 CREATE TABLE payments(id serial PRIMARY KEY,course_id integer,login_email varchar,outcome varchar,verification_version varchar);
 CREATE TABLE offering_policies(key varchar PRIMARY KEY,kind varchar,snapshot jsonb,published_at timestamptz);
 CREATE TABLE email_suppressions(id serial PRIMARY KEY,email varchar,cleared_at timestamptz);
 CREATE FUNCTION normalize_email_address(text) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT lower(trim($1))';`)
 await pool.query(waitlist);await pool.query(source)
 await pool.query(`INSERT INTO courses(id,title,slug,landing_enabled,landing_published,landing_consent_revision,commerce_price_minor,commerce_currency,commerce_grow_page_url,commerce_grow_page_id,commerce_registration_mode,commerce_reconciled,commerce_verification_policy) VALUES(1,'Synthetic course','synthetic',true,true,'approved',100,'ILS','https://pay.grow.link/test','page','open',true,'intentRequired');
 INSERT INTO users(id,email,role,google_subject) VALUES(1,'admin@example.invalid','admin',NULL),(2,'learner@example.invalid','learner','subject_2'),(3,'wrong@example.invalid','learner','subject_3');
 INSERT INTO offering_policies VALUES('approved','consent','{"wording":"Approved"}',now());`)
 const user={id:2,role:'learner',disabled:false,_strategy:'google-learner-session'},command=(action,expectedRevision,extra={})=>execute(pool,1,1,{action,expectedRevision,commandId:randomUUID(),...extra})
 const injectAuditFailure=()=>({connect:async()=>{
  const db=await pool.connect();return {query:(sql,args)=>{if(sql.startsWith('INSERT INTO conversion_journal'))throw Error('injected journal failure');return db.query(sql,args)},release:()=>db.release()}
 }})
 await t.test('advisory minimum and draft never start clock; audit failure rolls back projection',async()=>{
  await assert.rejects(()=>execute(injectAuditFailure(),1,1,{action:'save',expectedRevision:0,commandId:randomUUID(),recommendedMinimum:1}))
  assert.equal((await pool.query('SELECT count(*)::int n FROM registration_offerings')).rows[0].n,0)
  const draft=await command('save',0,{recommendedMinimum:1});assert.equal(draft.state,'draft');assert.equal(draft.starts_at,null)
  const confirmed=await command('confirm',1);assert.equal(confirmed.state,'ready');assert.equal(confirmed.expires_at,null)
 })
 await transaction(pool,async db=>{
  await db.query("INSERT INTO course_cohorts(id,course_id,key,label,delivery_type) VALUES(1,1,'original','Original cohort','recorded')")
  await db.query("INSERT INTO course_waitlist_entries(id,course_id,cohort_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES(1,1,1,'Synthetic Learner','learner@example.invalid','waiting','course_page',now(),now(),'approved-opening-reminder-v1'),(2,1,NULL,'Nonconverted Lead','later@example.invalid','notified','course_page',now(),now(),'approved-opening-reminder-v1')")
 })
 let batch
 await t.test('preview is read only; immutable exact snapshot excludes late joins; launch gives fresh 48h',async()=>{
  const before=await pool.query('SELECT count(*)::int n FROM conversion_journal')
  const p=await preview(pool,1,'opening');assert.equal(p.snapshot.recipients.length,2)
  assert.equal((await pool.query('SELECT count(*)::int n FROM conversion_journal')).rows[0].n,before.rows[0].n)
  batch=await prepareBatch(pool,1,1,{commandId:randomUUID(),kind:'opening',digest:p.digest,after:0})
  await transaction(pool,db=>db.query("INSERT INTO course_waitlist_entries(id,course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES(3,1,'Late Lead','late@example.invalid','waiting','course_page',now(),now(),'approved-opening-reminder-v1')"))
  const launch={commandId:randomUUID(),batchId:batch.id,digest:batch.digest,expectedRevision:2,acknowledgment:manualAcknowledgment,commitAtExpiry:true}
  await assert.rejects(()=>approveBatch(pool,1,1,{...launch,digest:'0'.repeat(64)}))
  await assert.rejects(()=>approveBatch(pool,1,1,{...launch,commitAtExpiry:false}))
  await assert.rejects(()=>approveBatch(injectAuditFailure(),1,1,launch))
  assert.equal((await pool.query('SELECT state FROM registration_offerings')).rows[0].state,'ready')
  await assert.rejects(()=>launchBatch(pool,1,1,launch),/transport_disabled/)
  assert.equal((await pool.query('SELECT starts_at FROM registration_offerings')).rows[0].starts_at,null)
  const result=await approveBatch(pool,1,1,launch)
  assert.equal(+new Date(result.expiresAt)-+new Date(result.startsAt),priorityDuration)
  assert.deepEqual(await approveBatch(pool,1,1,launch),JSON.parse(JSON.stringify(result)))
  assert.equal((await pool.query('SELECT count(*)::int n FROM waitlist_invitations')).rows[0].n,2)
  await assert.rejects(()=>command('public',3))
 })
 let checkout
 await t.test('cancellation audit failure rolls back every pending projection',async()=>{
  await assert.rejects(()=>execute(injectAuditFailure(),1,1,{action:'cancel',expectedRevision:3,commandId:randomUUID()}))
  assert.equal((await pool.query('SELECT state FROM registration_offerings')).rows[0].state,'priority_open')
  assert.equal((await pool.query('SELECT status FROM conversion_dispatches')).rows[0].status,'approved')
 })
 await t.test('verified correct identity, wrong/unverified identity, replay and concurrent claims',async()=>{
  for(const invalid of [{...user,id:3},{...user,_strategy:'local-jwt'},null])await assert.rejects(()=>claimCheckout(pool,1,invalid,{requestId:randomUUID(),payload:{consent:'approved'}}))
  const req={requestId:randomUUID(),payload:{consent:'approved'}}
  const results=await Promise.all([claimCheckout(pool,1,user,req),claimCheckout(pool,1,user,{...req,requestId:randomUUID()})]);assert.equal(results[0].id,results[1].id);checkout=results[0]
  assert.equal((await claimCheckout(pool,1,user,req)).id,checkout.id)
  await assert.rejects(()=>claimCheckout(pool,1,user,{...req,payload:{consent:'changed'}}))
  assert.equal((await pool.query("SELECT count(*)::int n FROM conversion_checkouts WHERE status='pending'")).rows[0].n,1)
 })
 await t.test('reconciliation uncertainty cannot restart; journal failure rolls back; proven failure permits new request',async()=>{
  await assert.rejects(()=>reconcileCheckout(pool,1,1,{checkoutId:checkout.id,provenCannotSettle:false,evidenceReference:'uncertain'}))
  await assert.rejects(()=>reconcileCheckout(injectAuditFailure(),1,1,{checkoutId:checkout.id,provenCannotSettle:true,evidenceReference:'synthetic-confirmed-no-settlement'}))
  assert.equal((await pool.query('SELECT status FROM conversion_checkouts')).rows[0].status,'pending')
  await reconcileCheckout(pool,1,1,{checkoutId:checkout.id,provenCannotSettle:true,evidenceReference:'synthetic-confirmed-no-settlement'})
  checkout=await claimCheckout(pool,1,user,{requestId:randomUUID(),payload:{consent:'approved'}})
  assert.equal(checkout.status,'pending')
 })
 await t.test('settlement requires persisted matching payment/enrollment; duplicate settlement idempotent',async()=>{
  await transaction(pool,async db=>{
   await db.query("INSERT INTO payments(id,course_id,login_email,outcome,verification_version,conversion_checkout_id) VALUES(1,1,'learner@example.invalid','enrolled','intent-v1',$1)",[checkout.id])
   await db.query('INSERT INTO enrollments(id,user_id,course_id,conversion_offering_id,conversion_checkout_id) VALUES(1,2,1,$1,$2)',[checkout.offering_id,checkout.id])
  })
  const evidence={paymentId:1,enrollmentId:1,providerReference:'synthetic-receipt'}
  await assert.rejects(()=>transaction(injectAuditFailure(),db=>settleCheckout(db,checkout.id,evidence)))
  assert.equal((await pool.query('SELECT status FROM conversion_checkouts WHERE id=$1',[checkout.id])).rows[0].status,'pending')
  assert.deepEqual(await transaction(pool,db=>settleCheckout(db,checkout.id,evidence)),{enrollmentId:1})
  assert.deepEqual(await transaction(pool,db=>settleCheckout(db,checkout.id,evidence)),{enrollmentId:1})
  await assert.rejects(()=>claimCheckout(pool,1,user,{requestId:randomUUID(),payload:{}}))
  assert.equal((await pool.query('SELECT cohort_id,status FROM course_waitlist_entries WHERE id=1')).rows[0].cohort_id,1)
 })
 await t.test('suppression wins over snapshot; reminder only accepted opening recipients and once',async()=>{
  await pool.query("INSERT INTO email_suppressions(email) VALUES('later@example.invalid')")
  await transaction(pool,async db=>{
   await db.query("UPDATE registration_offerings SET starts_at=now()-interval '36 hours',expires_at=now()+interval '12 hours' WHERE course_id=1")
   await db.query("UPDATE waitlist_invitations SET expires_at=(SELECT expires_at FROM registration_offerings WHERE course_id=1) WHERE status='active'")
  })
  assert.equal((await preview(pool,1,'reminder')).snapshot.recipients.length,0)
  await pool.query("UPDATE email_suppressions SET cleared_at=now()")
  assert.equal((await preview(pool,1,'reminder')).snapshot.recipients.length,0)
  await transaction(pool,db=>db.query("UPDATE conversion_recipients SET status='sent' WHERE invitation_id=(SELECT id FROM waitlist_invitations WHERE entry_id=2) AND kind='opening'"))
  const p=await preview(pool,1,'reminder');assert.equal(p.snapshot.recipients.length,1);assert.equal(p.snapshot.recipients[0].id,2)
  const reminder=await prepareBatch(pool,1,1,{commandId:randomUUID(),kind:'reminder',digest:p.digest,after:0})
  assert.equal((await preview(pool,1,'reminder')).snapshot.recipients.length,1)
  await approveBatch(pool,1,1,{commandId:randomUUID(),batchId:reminder.id,digest:reminder.digest,expectedRevision:3,acknowledgment:manualAcknowledgment,commitAtExpiry:true})
 })
 await t.test('direct PostgreSQL UPDATE DELETE TRUNCATE reject immutable journal',async()=>{
  for(const sql of ["UPDATE conversion_journal SET kind='changed'",'DELETE FROM conversion_journal','TRUNCATE conversion_journal'])await assert.rejects(()=>pool.query(sql),/append-only/)
  for(const sql of ["UPDATE conversion_journal SET kind='changed'",'DELETE FROM conversion_journal','TRUNCATE conversion_journal'])await assert.rejects(()=>transaction(pool,db=>db.query(sql)),/append-only/)
 })
 await t.test('restricted worker cannot mutate evidence or disable guards',async()=>{
  const role='conversion_worker_'+Date.now();await pool.query('CREATE ROLE '+role+' NOLOGIN');await pool.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);await pool.query('GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON conversion_journal TO '+role)
  const db=await pool.connect();try {await db.query('SET ROLE '+role);for(const q of ["UPDATE conversion_journal SET kind='changed'",'DELETE FROM conversion_journal','TRUNCATE conversion_journal','ALTER TABLE conversion_journal DISABLE TRIGGER ALL','DROP TABLE conversion_journal','DROP FUNCTION conversion_guard() CASCADE'])await assert.rejects(()=>db.query(q));await db.query('RESET ROLE');await db.query('REVOKE UPDATE,DELETE,TRUNCATE ON conversion_journal FROM '+role);await db.query('SET ROLE '+role);const {assertConversionRuntime}=await import('../conversion/runtime-role.ts');await assertConversionRuntime(db)}finally{await db.query('RESET ROLE');db.release()}
 })
 await t.test('expiry never publicly opens; nonconverted records and preference survive; manual command opens',async()=>{
  await transaction(pool,async db=>{
   await db.query("UPDATE registration_offerings SET starts_at=now()-interval '49 hours',expires_at=now()-interval '1 hour' WHERE course_id=1")
   await db.query("UPDATE waitlist_invitations SET expires_at=(SELECT expires_at FROM registration_offerings WHERE course_id=1) WHERE status='active'")
  })
  await assert.rejects(()=>claimCheckout(pool,1,user,{requestId:randomUUID(),payload:{}}))
  assert.equal((await pool.query('SELECT state FROM registration_offerings')).rows[0].state,'priority_open')
  assert.equal((await pool.query('SELECT status FROM course_waitlist_entries WHERE id=2')).rows[0].status,'notified')
  assert.equal((await command('public',3)).state,'public_open')
 })
 await t.test('405 recipient frozen campaign, replacement, no late joins, bounded dispatch continuation and result rollback',async()=>{
  await pool.query("INSERT INTO courses SELECT 2,'Large course','large',archived_at,registration_paused,landing_enabled,landing_published,landing_consent_revision,commerce_price_minor,commerce_currency,commerce_grow_page_url,commerce_grow_page_id,commerce_registration_mode,commerce_reconciled,commerce_verification_policy,interest_form_open,updated_at FROM courses WHERE id=1")
  await execute(pool,2,1,{action:'save',expectedRevision:0,commandId:randomUUID()})
  await execute(pool,2,1,{action:'confirm',expectedRevision:1,commandId:randomUUID()})
  await transaction(pool,db=>db.query("INSERT INTO course_waitlist_entries(id,course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) SELECT 1000+n,2,'Synthetic','lead'||n||'@example.invalid','waiting','course_page',now(),now(),'approved-opening-reminder-v1' FROM generate_series(1,405) n"))
  const p=await preview(pool,2,'opening');assert.equal(p.snapshot.count,405);assert.equal(p.snapshot.recipients.length,5)
  const first=await prepareBatch(pool,2,1,{commandId:randomUUID(),kind:'opening',digest:p.digest,after:0})
  const next=await prepareBatch(pool,2,1,{commandId:randomUUID(),kind:'opening',digest:p.digest,after:0})
  assert.notEqual(first.id,next.id)
  assert.equal((await pool.query('SELECT status FROM conversion_dispatches WHERE id=$1',[first.id])).rows[0].status,'cancelled')
  assert.equal((await pool.query('SELECT count(*)::int n FROM conversion_recipients WHERE batch_id=$1',[next.id])).rows[0].n,405)
  await transaction(pool,db=>db.query("INSERT INTO course_waitlist_entries(id,course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES(1500,2,'Late','late-large@example.invalid','waiting','course_page',now(),now(),'approved-opening-reminder-v1')"))
  let calls=0
  const accepted={...synthetic,async send(){calls++;return {ok:true,messageId:'synthetic-'+calls}}}
  await launchBatch(pool,2,1,{commandId:randomUUID(),batchId:next.id,digest:next.digest,expectedRevision:2,acknowledgment:manualAcknowledgment,commitAtExpiry:true},accepted)
  assert.equal(calls,200)
  const {dispatchBatch,reconcileDelivery}=await import('../conversion/dispatch.ts')
  await dispatchBatch(pool,2,next.id,1,accepted);await dispatchBatch(pool,2,next.id,1,accepted)
  assert.equal(calls,405)
  assert.equal((await pool.query('SELECT count(*)::int n FROM waitlist_invitations WHERE entry_id=1500')).rows[0].n,0)
  const r=(await pool.query('SELECT id FROM conversion_recipients WHERE batch_id=$1 LIMIT 1',[next.id])).rows[0]
  await transaction(pool,db=>db.query("UPDATE conversion_recipients SET status='unknown',updated_at=now()-interval '31 minutes' WHERE id=$1",[r.id]))
  await assert.rejects(()=>reconcileDelivery(pool,2,1,{recipientId:r.id,provenNotDelivered:false,reauthorize:true,evidenceReference:'uncertain'}))
  await reconcileDelivery(pool,2,1,{recipientId:r.id,provenNotDelivered:true,reauthorize:true,evidenceReference:'synthetic-confirmed-nondelivery'})
  await assert.rejects(()=>dispatchBatch(injectAuditFailure(),2,next.id,1,accepted));assert.equal(calls,405)
  let resultFailure=true
  const faulty={query:pool.query.bind(pool),connect:async()=>{const db=await pool.connect();return {query:(sql,args)=>{if(resultFailure&&sql.startsWith('INSERT INTO conversion_journal')&&args[1]==='dispatch_result'){resultFailure=false;throw Error('result journal failure')}return db.query(sql,args)},release:()=>db.release()}}}
  await dispatchBatch(faulty,2,next.id,1,accepted);assert.equal(calls,406)
  assert.equal((await pool.query('SELECT status FROM conversion_recipients WHERE id=$1',[r.id])).rows[0].status,'unknown')
  await dispatchBatch(pool,2,next.id,1,accepted);assert.equal(calls,406)
 })
 await t.test('address lock serializes opt-out with final transport and suppresses future attempts',async()=>{
  const {dispatchBatch,reconcileDelivery}=await import('../conversion/dispatch.ts')
  const r=(await pool.query("SELECT r.id,i.entry_id FROM conversion_recipients r JOIN waitlist_invitations i ON i.id=r.invitation_id WHERE i.offering_id=(SELECT id FROM registration_offerings WHERE course_id=2) AND r.status='unknown' ORDER BY r.id LIMIT 1")).rows[0]
  await transaction(pool,db=>db.query("UPDATE conversion_recipients SET updated_at=now()-interval '31 minutes' WHERE id=$1",[r.id]))
  await reconcileDelivery(pool,2,1,{recipientId:r.id,provenNotDelivered:true,reauthorize:true,evidenceReference:'synthetic-nondelivery'})
  let release,entered
  const blocked=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve)
  const sending=dispatchBatch(pool,2,(await pool.query('SELECT batch_id FROM conversion_recipients WHERE id=$1',[r.id])).rows[0].batch_id,1,{...synthetic,async send(){entered();await blocked;return {ok:true,messageId:'synthetic-race'}}})
  await started
  let optedOut=false
  const optout=applyOptOut(pool,{entryId:r.entry_id,courseId:2}).then(()=>{optedOut=true})
  await new Promise(resolve=>setTimeout(resolve,30));assert.equal(optedOut,false)
  release();await sending;await optout
  assert.equal((await pool.query('SELECT status FROM course_waitlist_entries WHERE id=$1',[r.entry_id])).rows[0].status,'unsubscribed')
  const {assertConversionRuntime}=await import('../conversion/runtime-role.ts');await assert.rejects(()=>assertConversionRuntime(pool),/restricted_conversion_runtime_required/)
 })
 await t.test('a committed active dispatch cannot be requeued before submission and its attempt remains fenced',async()=>{
  const {dispatchBatch,reconcileDelivery}=await import('../conversion/dispatch.ts')
  const r=(await pool.query("SELECT r.* FROM conversion_recipients r JOIN conversion_dispatches d ON d.id=r.batch_id JOIN registration_offerings o ON o.id=d.offering_id WHERE o.course_id=2 AND r.status='sent' ORDER BY r.id DESC LIMIT 1")).rows[0]
  await transaction(pool,db=>db.query("UPDATE conversion_recipients SET status='pending',attempts=0 WHERE id=$1",[r.id]))
  let resume,entered,calls=0
  const blocked=new Promise(resolve=>resume=resolve),committed=new Promise(resolve=>entered=resolve)
  const pausing={query:pool.query.bind(pool),connect:async()=>{const db=await pool.connect();let intent=false;return {release:()=>db.release(),query:async(sql,args)=>{if(sql.startsWith('INSERT INTO conversion_journal')&&args[1]==='dispatch_intent')intent=true;const result=await db.query(sql,args);if(sql==='COMMIT'&&intent){intent=false;entered();await blocked}return result}}}}
  const sending=dispatchBatch(pausing,2,r.batch_id,1,{...synthetic,async send(){calls++;return {ok:true,messageId:'fenced'}}})
  await committed
  try{await assert.rejects(()=>reconcileDelivery(pool,2,1,{recipientId:r.id,provenNotDelivered:true,reauthorize:true,evidenceReference:'no-receipt-yet'}));assert.equal(calls,0)}finally{resume()}
  await sending
  assert.equal(calls,1)
  const final=(await pool.query('SELECT status,attempts,idempotency_key FROM conversion_recipients WHERE id=$1',[r.id])).rows[0]
  assert.equal(final.status,'sent');assert.equal(final.attempts,1);assert.equal(final.idempotency_key,r.idempotency_key)
 })
 await t.test('public verified consent full coupon enrollment settles with correlated evidence; audit rollback is atomic',async()=>{
  await pool.query(`SELECT setval(pg_get_serial_sequence('enrollments','id'),100);SELECT setval(pg_get_serial_sequence('payments','id'),100);
   ALTER TABLE users ADD COLUMN name varchar, ADD COLUMN source varchar, ADD COLUMN phone varchar, ADD COLUMN marketing_consent boolean DEFAULT false, ADD COLUMN marketing_consent_at timestamptz, ADD COLUMN external_ids_smoove_id varchar, ADD COLUMN external_ids_brevo_id varchar, ADD COLUMN external_ids_payment_customer_id varchar, ADD COLUMN updated_at timestamptz;
   ALTER TABLE enrollments ADD COLUMN revoked_reason varchar, ADD COLUMN updated_at timestamptz, ADD UNIQUE(course_id,user_id);
   ALTER TABLE payments ADD COLUMN provider varchar, ADD COLUMN inbox_id integer, ADD COLUMN transaction_id varchar, ADD COLUMN asmachta varchar, ADD COLUMN status_text varchar, ADD COLUMN sum numeric, ADD COLUMN payer_name varchar, ADD COLUMN payer_email varchar, ADD COLUMN payer_phone varchar, ADD COLUMN user_id integer, ADD COLUMN approve_status varchar, ADD COLUMN paid_at timestamptz;
   CREATE TABLE coupons(id serial PRIMARY KEY,course_id integer,code varchar,max_uses integer,uses integer,active boolean,expires_at timestamptz,updated_at timestamptz);
   CREATE TABLE coupon_guesses(ip varchar,email varchar,created_at timestamptz);
   CREATE TABLE coupon_redemptions(id serial PRIMARY KEY,coupon_id integer,course_id integer,email varchar,payment_id integer,user_id integer);
   CREATE TABLE course_consents(id serial PRIMARY KEY,first_name varchar,last_name varchar,email varchar,phone varchar,course_id integer,slug varchar,wording_version varchar,wording varchar,marketing_opt_in boolean,marketing_wording_version varchar,marketing_wording varchar,screening_id integer);
   UPDATE offering_policies SET snapshot='{"wording":"Approved","wordingVersion":"approved","marketingWording":"Approved marketing","marketingWordingVersion":"approved"}';
   INSERT INTO courses SELECT 3,'Coupon course','coupon-course',archived_at,registration_paused,landing_enabled,landing_published,landing_consent_revision,commerce_price_minor,commerce_currency,commerce_grow_page_url,commerce_grow_page_id,commerce_registration_mode,commerce_reconciled,commerce_verification_policy,interest_form_open,updated_at FROM courses WHERE id=1;
   UPDATE courses SET registration_paused=false WHERE id=3;
   INSERT INTO coupons(course_id,code,max_uses,uses,active) VALUES(3,'SYNTHETIC',5,0,true);`)
  await execute(pool,3,1,{action:'save',expectedRevision:0,commandId:randomUUID()});await execute(pool,3,1,{action:'confirm',expectedRevision:1,commandId:randomUUID()})
  await transaction(pool,db=>db.query("INSERT INTO course_waitlist_entries(id,course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES(1600,3,'Coupon Learner','wrong@example.invalid','waiting','course_page',now(),now(),'approved-opening-reminder-v1')"))
  const p=await preview(pool,3,'opening'),b=await prepareBatch(pool,3,1,{commandId:randomUUID(),kind:'opening',digest:p.digest,after:0})
  await approveBatch(pool,3,1,{commandId:randomUUID(),batchId:b.id,digest:b.digest,expectedRevision:2,acknowledgment:manualAcknowledgment,commitAtExpiry:true})
  const {conversionConsent}=await import('../conversion/public-checkout.ts')
  const input={slug:'coupon-course',fields:{firstName:'Coupon',lastName:'Learner',email:'wrong@example.invalid',phone:null,scholarshipCode:'SYNTHETIC',marketingOptIn:false},revision:'approved',requestId:randomUUID(),headers:new Headers()}
  const couponUser={...user,id:3}
  await assert.rejects(()=>conversionConsent(pool,user,input))
  await assert.rejects(()=>conversionConsent(injectAuditFailure(),couponUser,input))
  assert.equal((await pool.query('SELECT uses FROM coupons')).rows[0].uses,0)
  assert.equal((await pool.query('SELECT count(*)::int n FROM enrollments WHERE course_id=3')).rows[0].n,0)
  const result=await conversionConsent(pool,couponUser,input);assert.equal(result.url,'/courses/coupon-course/welcome');assert.deepEqual(await conversionConsent(pool,couponUser,input),result);assert.equal((await pool.query('SELECT uses FROM coupons')).rows[0].uses,1)
  const evidence=(await pool.query("SELECT c.status,c.payment_id,c.enrollment_id,p.conversion_checkout_id AS payment_checkout,n.conversion_checkout_id AS enrollment_checkout,r.payment_id AS redemption_payment FROM conversion_checkouts c JOIN payments p ON p.id=c.payment_id JOIN enrollments n ON n.id=c.enrollment_id JOIN coupon_redemptions r ON r.payment_id=p.id WHERE c.request_id=$1",[input.requestId])).rows[0]
  assert.equal(evidence.status,'settled');assert.equal(evidence.payment_checkout,evidence.enrollment_checkout);assert.equal(evidence.payment_id,evidence.redemption_payment)
  assert.equal((await pool.query('SELECT status FROM course_waitlist_entries WHERE id=1600')).rows[0].status,'converted')
 })
 await t.test('waitlist opt-out cancels invitation without touching enrollment access',async()=>{
  await applyOptOut(pool,{entryId:2,courseId:1})
  assert.equal((await pool.query('SELECT status FROM course_waitlist_entries WHERE id=2')).rows[0].status,'unsubscribed')
  assert.equal((await pool.query('SELECT revoked_at FROM enrollments WHERE id=1')).rows[0].revoked_at,null)
 })
 }finally{await pool.end()}
})
