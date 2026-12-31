import {handleSubmit} from '../waitlist/service.ts'
import {restoreMasaJourney} from '../journey/restore.ts'
/** Owned synthetic PostgreSQL fixture; network guard, mocked Make and capture only. */
import {syntheticMasaLogin} from '../journey/synthetic-login.ts'
import {journeyEndpoints} from '../journey/endpoints.ts'
import {captureJourneyEmails,journeyCaptures} from '../journey/capture.ts'
import {masaOperate} from '../emails/readiness/operations.ts'
import {masaPaymentStatus} from '../journey/status.ts'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,mkdtemp} from 'node:fs/promises'
import {getPayload, handleEndpoints} from 'payload'
import payloadConfig from '../payload.config'
import {execute} from '../conversion/store.ts'
import {openMasaJourney} from '../journey/open.ts'
import {invitedMasaIdentity} from '../journey/invitation.ts'
import {conversionConsent} from '../conversion/public-checkout.ts'
import {processGrowMakeCallback} from '../offering/grow-make.ts'
import {simulationConsent} from '../simulation/prerequisites.ts'
import {store} from '../auth/google-store.ts'
import {conversionEndpoints} from '../conversion/endpoints.ts'
import {csrfToken} from '../offering/request.ts'
import type {Pool} from '../database/transaction.ts'
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const url=new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55535');assert.equal(url.pathname,'/task135')
const payload=await getPayload({config:payloadConfig}),db=payload.db.pool,pool=db as unknown as Pool
const originalFetch=globalThis.fetch
globalThis.fetch=async()=>{throw Error('Journey proof forbids provider network')}
const config={paymentHost:'sandbox.grow.link',environment:'sandbox' as const,bUrl:'https://hook.eu1.make.com/synthetic-b',aUrl:'https://hook.eu1.make.com/synthetic-a',headerSecret:'local-only-test-header-00000000000000',notifyOrigin:'https://example.invalid',creationEnabled:true,requireMobile:true}
const fixture=JSON.parse(await readFile(new URL('../docs/specs/fixtures/sandbox-callback-proof130a.json',import.meta.url),'utf8'))
try{
 // A new database is mandatory: IDs below are fixtures, never hosted records.
 assert.equal((await db.query('SELECT count(*)::int n FROM courses')).rows[0].n,0)
 // Hosted migration uses text, while local schema push generates a select enum.
 await db.query("ALTER TABLE payments DROP CONSTRAINT payments_approval_outcome_check; ALTER TABLE payments ALTER COLUMN approval_outcome TYPE text USING approval_outcome::text; ALTER TABLE payments ADD CONSTRAINT payments_approval_outcome_check CHECK(approval_outcome IS NULL OR approval_outcome IN ('pending','approved','failed'))")
 for(let id=1;id<=8;id++)await payload.create({collection:'courses',data:{title:'TEST journey '+id,slug:id===8?'masa-banishima':'synthetic-course-'+id,format:'document',state:'draft',commerce:{registrationMode:'interest',priceMinor:52000,currency:'ILS'},landing:{enabled:true,published:true},schedule:{timeZone:'Asia/Jerusalem'}}})
 for(let id=1;id<=4;id++)await payload.create({collection:'users',data:{email:`protected-${id}@example.invalid`,name:'TEST fixture',role:id===1?'admin':'learner',password:'synthetic-local-password-only',testUser:true,disabled:false}})
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 await db.query("INSERT INTO course_registration_policies(course_id,mode) VALUES(8,'waitlist') ON CONFLICT(course_id) DO UPDATE SET mode='waitlist'")

 // Auth tables are SQL-only (not Payload collections); reuse their migration DDL.
 const authMigration=await readFile(new URL('../migrations/20261125_182533_add_google_learner_subject.ts',import.meta.url),'utf8')
 await db.query(authMigration.slice(authMigration.indexOf('CREATE TABLE "google_learner_attempts"'),authMigration.indexOf(';`)')+1))
 const protectedHash=async()=>(await db.query(`SELECT (SELECT md5(jsonb_agg(c ORDER BY id)::text) FROM courses c WHERE id<>8) courses,(SELECT md5(to_jsonb(u)::text) FROM users u WHERE id=4) user4,(SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t) templates`)).rows[0]
 const before=await protectedHash()
 const originalCourse=(await db.query('SELECT state,schedule_starts_at,schedule_ends_at,schedule_dates_announced FROM courses WHERE id=8')).rows[0]
 const originalMode=(await db.query('SELECT mode FROM course_registration_policies WHERE course_id=8')).rows[0].mode
 const {rows:[admin]}=await db.query("SELECT id FROM users WHERE role='admin' AND NOT disabled ORDER BY id LIMIT 1")
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 const {rows:[cohort]}=await db.query("INSERT INTO course_cohorts(course_id,key,label) VALUES(8,'synthetic-journey','TEST journey') RETURNING id")
 const email='journey-invited@example.com',revision='synthetic-journey-approved-reuse'
 await db.query("INSERT INTO course_waitlist_configurations(course_id,headline,short_description,confirmation_message,wording_version) VALUES(8,'','TEST fixture','TEST confirmed','synthetic-journey')")
 Object.assign(process.env,{WAITLIST_ENABLED:'true',WAITLIST_ORIGIN:'http://127.0.0.1:55535'})
 const preregistration=await handleSubmit(new Request('http://127.0.0.1:55535/courses/masa-banishima/waitlist/submit',{method:'POST',headers:{origin:'http://127.0.0.1:55535','sec-fetch-site':'same-origin','content-type':'application/json',accept:'application/json'},body:JSON.stringify({fullName:'Synthetic Journey',email,source:'direct'})}),pool,'masa-banishima')
 assert.equal(preregistration.status,200)
 const {rows:[entry]}=await db.query('SELECT id FROM course_waitlist_entries WHERE email_normalized=$1',[email])
 assert.ok(entry)
 Object.assign(process.env,{WAITLIST_CONVERSION_ENABLED:'true',GROW_MAKE_PAYMENTS_ENABLED:'true',GROW_MAKE_CREATION_ENABLED:'true',GROW_MAKE_ENVIRONMENT:'sandbox',GROW_MAKE_PAYMENT_HOST:'sandbox.grow.link',GROW_MAKE_B_URL:config.bUrl,GROW_MAKE_A_URL:config.aUrl,GROW_MAKE_HEADER_SECRET:config.headerSecret,GROW_MAKE_NOTIFY_ORIGIN:config.notifyOrigin,GROW_MAKE_REQUIRE_MOBILE:'true',WAITLIST_CONVERSION_CONSENT_VERSIONS:'synthetic-journey'})
 await db.query("INSERT INTO offering_policies(key,kind,snapshot,approved_by,approval_reference,published_at) VALUES($1,'consent',$2,'synthetic','local proof approved source reuse',now())",[revision,JSON.stringify(simulationConsent)])
 await db.query("UPDATE courses SET commerce_price_minor=36000,commerce_registration_mode='open',landing_enabled=true,landing_published=true,landing_consent_revision=$1,commerce_verification_policy='intentRequired' WHERE id=8",[revision])
 const testYear=new Date().getUTCFullYear()+1
 const input={commandId:randomUUID(),expectedRevision:0,cohortId:cohort.id,startsAt:`${testYear}-02-01T19:00:00Z`,endsAt:`${testYear}-02-02T19:00:00Z`,publishReviewedCourse:true}
 delete process.env.MASA_JOURNEY_ENABLED
 await assert.rejects(()=>openMasaJourney(pool,admin.id,8,input),/journey_disabled/)
 process.env.MASA_JOURNEY_ENABLED='true'
 await assert.rejects(()=>openMasaJourney(pool,admin.id,4,input),/course_unavailable/)
 const endpoint=conversionEndpoints.find(e=>e.path.endsWith('/journey-open'))!
 const invoke=async(user:unknown,body:unknown,origin='https://example.invalid')=>{
  const request=new Request('https://example.invalid/admin/api/waitlist-conversion/courses/8/journey-open',{method:'POST',headers:{origin,'content-type':'application/json','sec-fetch-site':'same-origin'},body:JSON.stringify(body)})
  return endpoint.handler({user,headers:request.headers,body:request.body,routeParams:{id:'8'},payload:{db:{pool}}} as never)
 }
 assert.equal((await invoke({role:'learner'},input)).status,403)
 assert.equal((await invoke({id:admin.id,role:'admin'},input)).status,403)
 assert.equal((await invoke({id:admin.id,role:'admin'},{...input,csrf:csrfToken('conversion:8',process.env.PAYLOAD_SECRET!)},'https://attacker.invalid')).status,403)
// Concurrent price edit after the initial snapshot must be seen under the row lock.
 let priceEntered!:()=>void,priceRelease!:()=>void
 const priceRead=new Promise<void>(r=>priceEntered=r),priceHold=new Promise<void>(r=>priceRelease=r)
 const pausedPrice={query:db.query.bind(db),connect:async()=>{
  const c=await db.connect();return {query:async(sql:string,args:unknown[])=>{
   const result=await c.query(sql,args)
   if(sql==="SELECT id,commerce_price_minor,commerce_currency FROM courses WHERE slug='masa-banishima'"){priceEntered();await priceHold}
   return result
  },release:()=>c.release()}
 }} as unknown as Pool
 const priceOpening=openMasaJourney(pausedPrice,admin.id,8,input).then(()=>({error:''}),error=>({error:error.message}))
 await priceRead;await db.query('UPDATE courses SET commerce_price_minor=52000 WHERE id=8');priceRelease()
 assert.equal((await priceOpening).error,'reviewed_grow_make_price_required')
 await db.query('UPDATE courses SET commerce_price_minor=36000 WHERE id=8')
 const opened=await openMasaJourney(pool,admin.id,8,input)
 assert.equal(opened.invitations,1)
 // Reproduce the migration's approved_by column, independent of schema push.
 const columns=(await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='conversion_dispatches' AND column_name LIKE 'approved_by%'" )).rows.map(r=>r.column_name)
 if(columns.includes('approved_by_id'))await db.query('ALTER TABLE conversion_dispatches RENAME COLUMN approved_by_id TO approved_by')
 await db.query("SELECT set_config('conversion.command','authorized',false)")
 const offering=(await db.query('SELECT id FROM registration_offerings WHERE course_id=8')).rows[0].id
 await db.query("INSERT INTO conversion_dispatches(offering_id,opening_revision,kind,snapshot,digest,approved_by) VALUES($1,1,'opening','{}','synthetic', $2)",[offering,admin.id])
 const adminLogin=await payload.login({collection:'users',data:{email:'protected-1@example.invalid',password:'synthetic-local-password-only'}})
 const dispatchRead=async(token?:string)=>handleEndpoints({config:payloadConfig,request:new Request('https://example.invalid/admin/api/conversion-dispatches?depth=0&limit=100&where[offering][equals]='+offering,{headers:token?{Authorization:'JWT '+token}:{}})})
 const dispatchResponse=await dispatchRead(adminLogin.token)
 assert.equal(dispatchResponse.status,200)
 const dispatchBody=await dispatchResponse.json();assert.equal(dispatchBody.totalDocs,1);assert.equal(dispatchBody.docs[0].approvedBy,admin.id)
 assert.equal((await dispatchRead()).status,403)
 console.log('PASS dispatch REST regression: migrated approved_by mapping; authenticated filtered read 200; anonymous 403')

 assert.equal((await db.query('SELECT state FROM courses WHERE id=8')).rows[0].state,'published')
 process.env.APP_ENV='staging';process.env.EMAIL_CAPTURE_DIR=await mkdtemp(process.env.TMPDIR!+'/capture-')
 assert.equal((await captureJourneyEmails(pool,8,'opening')).blocked,'readiness')
 await masaOperate(pool,cohort.id,admin.id,{action:'approve'})
 const {rows:[ordering]}=await db.query('SELECT e.requested_at<r.approved_at AS before FROM course_waitlist_entries e CROSS JOIN cohort_email_readiness r WHERE e.id=$1 AND r.cohort_id=$2 AND r.invalidated_at IS NULL',[entry.id,cohort.id])
 assert.equal(ordering.before,true)
 assert.equal((await captureJourneyEmails(pool,8,'opening')).captured,1)
 assert.equal((await captureJourneyEmails(pool,8,'opening')).captured,0)
 assert.equal((await journeyCaptures()).length,1)
 assert.ok((await journeyCaptures())[0].text.includes('1 בפברואר '+testYear));assert.match((await journeyCaptures())[0].text,/21:00/)
 await masaOperate(pool,cohort.id,admin.id,{action:'revoke'})
 assert.equal((await captureJourneyEmails(pool,8,'opening')).blocked,'readiness')
 await masaOperate(pool,cohort.id,admin.id,{action:'approve'})

 assert.deepEqual(JSON.parse(JSON.stringify(await openMasaJourney(pool,admin.id,8,input))),JSON.parse(JSON.stringify(opened)))
 assert.equal((await db.query('SELECT schedule_starts_at FROM courses WHERE id=8')).rows[0].schedule_starts_at.toISOString(),input.startsAt.replace('Z','.000Z'))
 assert.equal(await invitedMasaIdentity(db,{email,email_verified:true},'/courses/masa-banishima/consent'),true)
 assert.equal(await invitedMasaIdentity(db,{email:'stranger@example.invalid',email_verified:true},'/courses/masa-banishima/consent'),false)
 const identities=store({db:{pool}} as never)
 assert.deepEqual(await identities.signIn({sub:'synthetic-stranger',email:'stranger@example.invalid',email_verified:true},null,'/courses/masa-banishima/consent'),{reason:'unknown_email'})
 const signup=journeyEndpoints.find(e=>e.method==='post')!
 const signupRequest=(user:unknown,body:unknown)=>{
  const request=new Request('https://example.invalid/admin/api/masa-journey',{method:'POST',headers:{origin:'https://example.invalid','sec-fetch-site':'same-origin','content-type':'application/json'},body:JSON.stringify(body)})
  return signup.handler({user,headers:request.headers,body:request.body,payload:{db:{pool},find:async()=>({docs:[]})}} as never)
 }
 assert.equal((await signupRequest({role:'learner'},{action:'account',email})).status,403)
 assert.equal((await signupRequest({id:admin.id,role:'admin'},{action:'account',email:'not-invited@example.com'})).status,403)
 const minted=await signupRequest({id:admin.id,role:'admin'},{action:'account',email})
 assert.equal(minted.status,200)
 const loginUrl=new URL((await minted.json()).login,'https://example.invalid')
 const login=await syntheticMasaLogin({db:{pool}} as never,new Request(loginUrl))
 assert.equal(login.status,303);assert.match(login.headers.get('set-cookie')!,/HttpOnly; Secure; SameSite=Lax/)
 assert.equal((await syntheticMasaLogin({db:{pool}} as never,new Request(loginUrl))).status,403,'single-use signup')
 const signed=(await db.query('SELECT id,test_user FROM users WHERE email=$1',[email])).rows[0]
 assert.equal(signed.test_user,true)

 assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1',[signed.id])).rows[0].n,0)
 const user={id:signed.id,role:'learner',disabled:false,_strategy:'google-learner-session'}
 const unpaidLearner=await payload.findByID({collection:'users',id:signed.id})
 await assert.rejects(()=>payload.find({collection:'courses',user:unpaidLearner,overrideAccess:false,where:{id:{equals:8}}}),/not allowed/i)
 let bCalls=0,aCalls=0,request:Record<string,string>={}
 const binding={paymentLinkProcessId:'91604',paymentLinkProcessToken:'0'.repeat(32)}
 const send:typeof fetch=async(_url,options)=>{
  bCalls++;request=JSON.parse(String(options?.body))
  // Creation commits before mock network; no course/offering lock spans Make.
  const c=await db.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM registration_offerings WHERE course_id=8 FOR UPDATE NOWAIT');await c.query('ROLLBACK')}finally{c.release()}
  return Response.json({status:1,err:'',...request,...binding,paymentUrl:'https://sandbox.grow.link/synthetic'})
 }
 const consent={slug:'masa-banishima',fields:{firstName:'Synthetic',lastName:'Journey',email,phone:'0500000000',scholarshipCode:null,marketingOptIn:false},revision,requestId:randomUUID(),headers:new Headers()}
 await assert.rejects(()=>conversionConsent(pool,user,{...consent,fields:{...consent.fields,phone:''}},{config,send}),/mobile_required/)
 assert.equal((await db.query('SELECT count(*)::int n FROM conversion_checkouts WHERE learner_id=$1',[signed.id])).rows[0].n,0,'invalid preparation rolls back checkout')
 assert.equal((await db.query('SELECT status FROM waitlist_invitations WHERE entry_id=$1',[entry.id])).rows[0].status,'active')
 assert.equal((await conversionConsent(pool,user,consent,{config,send})).url,'https://sandbox.grow.link/synthetic')
 assert.equal((await conversionConsent(pool,user,consent,{config,send})).url,'https://sandbox.grow.link/synthetic');assert.equal(bCalls,1)
 const firstRequest={...request},batchRequests:{request:Record<string,string>;userId:number;entryId:number}[]=[]
 for(let n=0;n<6;n++){
  const email=`journey-batch-${n}@example.invalid`
  const {rows:[e]}=await db.query("INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,first_source,requested_at,status_changed_at,request_wording_version) VALUES(8,'Synthetic Batch',$1,'direct',now(),now(),'synthetic-journey') RETURNING id",[email])
  await db.query("SELECT set_config('conversion.command','authorized',false)")
  await db.query("INSERT INTO waitlist_invitations(entry_id,offering_id,opening_revision,expires_at,status) SELECT $1,id,opening_revision,expires_at,'active' FROM registration_offerings WHERE course_id=8",[e.id])
  const account=await identities.signIn({sub:'synthetic-batch-'+n,email,email_verified:true},null,'/courses/masa-banishima/consent')
  assert.ok('id'in account);if(!('id'in account))throw Error('batch account')
  const result=await conversionConsent(pool,{id:account.id,role:'learner',disabled:false,_strategy:'google-learner-session'},{...consent,fields:{...consent.fields,email},requestId:randomUUID()},{config,send})
  assert.equal(result.url,'https://sandbox.grow.link/synthetic');batchRequests.push({request:{...request},userId:account.id,entryId:e.id})
 }
 assert.equal(bCalls,7,'seven learners each receive their own B call')
 request=firstRequest
 const callback=(dbPool=pool,transaction='synthetic-journey-transaction',patch:Record<string,unknown>={})=>processGrowMakeCallback(dbPool,{secret:request.notifyUrl.split('/').pop()!,body:Buffer.from(JSON.stringify({...fixture.body,data:{...fixture.body.data,customFields:{cField1:request.registrationId},transactionId:transaction,...binding,...patch}})),contentType:'application/json',oversized:false},{transport:{aUrl:config.aUrl,headerSecret:config.headerSecret},send:async()=>{aCalls++;return Response.json({status:'1',err:''})}})
 await assert.rejects(()=>conversionConsent(pool,user,{...consent,fields:{...consent.fields,phone:'0501111111'}},{config,send}),/request_replay_conflict/)
 assert.equal(bCalls,7)
// Pause callback after the offering lock, then queue an opening command on it.
 let entered!:()=>void,release!:()=>void
 const locked=new Promise<void>(r=>entered=r),hold=new Promise<void>(r=>release=r)
 const paused={query:db.query.bind(db),connect:async()=>{
  const c=await db.connect()
  return {query:async(sql:string,args:unknown[])=>{
   const result=await c.query(sql,args)
   if(sql==='SELECT * FROM registration_offerings WHERE id=$1 FOR UPDATE'){entered();await hold}
   return result
  },release:()=>c.release()}
 }} as unknown as Pool
 const pendingCallback=callback(paused);await locked
 const pendingOpen=openMasaJourney(pool,admin.id,8,{...input,commandId:randomUUID(),expectedRevision:opened.revision}).then(()=>({error:''}),error=>({error:error.message}))
 let waiting=false
 for(let n=0;n<100;n++){
  waiting=(await db.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT * FROM registration_offerings WHERE course_id=%'")).rowCount!>0
  if(waiting)break
  await new Promise(r=>setTimeout(r,20))
 }
 assert.equal(waiting,true,'opening is actually queued behind callback offering lock')
 // A paid outstanding link still settles when only the new creation switch is off.
 delete process.env.MASA_JOURNEY_ENABLED
 const released=Date.now();release()
 assert.equal((await pendingCallback).status,200)
 assert.equal((await pendingOpen).error,'close_before_editing')
 assert.ok(Date.now()-released<1500,'no readiness/offering lock cycle or 3s lock timeout')
 assert.equal((await callback()).status,200)
 assert.equal(aCalls,1)
 assert.equal((await db.query('SELECT status FROM course_waitlist_entries WHERE id=$1',[entry.id])).rows[0].status,'converted')
 assert.equal((await db.query('SELECT status FROM conversion_checkouts WHERE learner_id=$1',[signed.id])).rows[0].status,'settled')
 assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1 AND course_id=8',[signed.id])).rows[0].n,1)
 assert.equal((await db.query("SELECT count(*)::int n FROM course_waitlist_status_events WHERE entry_id=$1 AND to_status='converted'",[entry.id])).rows[0].n,1)
 const settledBefore=(await db.query('SELECT status,payment_id,enrollment_id,provider_reference FROM conversion_checkouts WHERE learner_id=$1',[signed.id])).rows[0]
 assert.equal((await callback(pool,'synthetic-different-transaction-after-settlement')).result,'review')
 assert.equal((await callback(pool,'synthetic-different-transaction-after-settlement')).status,200)
 assert.deepEqual((await db.query('SELECT status,payment_id,enrollment_id,provider_reference FROM conversion_checkouts WHERE learner_id=$1',[signed.id])).rows[0],settledBefore,'additional transaction preserves terminal settlement identity')
 assert.equal((await db.query("SELECT count(*)::int n FROM payments WHERE transaction_id='synthetic-different-transaction-after-settlement' AND outcome='needs_review'")).rows[0].n,1)
 assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1 AND course_id=8',[signed.id])).rows[0].n,1)
 assert.equal((await db.query("SELECT count(*)::int n FROM course_waitlist_status_events WHERE entry_id=$1 AND to_status='converted'",[entry.id])).rows[0].n,1)
 assert.equal(aCalls,1,'additional transaction and duplicate review never call Make A')
 // First receipts after cancellation or invitation expiry are retained for review,
 // with no enrollment, conversion, or acknowledgment of an unaccepted payment.
 for(const [n,mode] of ['cancelled','expired'].entries()){
  const b=batchRequests[n];request=b.request
  if(mode==='cancelled')await db.query("WITH authorized AS MATERIALIZED (SELECT set_config('conversion.command','authorized',true)) UPDATE waitlist_invitations SET status='cancelled' FROM authorized WHERE entry_id=$1",[b.entryId])
  else await db.query("WITH authorized AS MATERIALIZED (SELECT set_config('conversion.command','authorized',true)) UPDATE waitlist_invitations SET expires_at=now()-interval '1 second' FROM authorized WHERE entry_id=$1",[b.entryId])
  const tx='synthetic-review-'+mode
  assert.equal((await callback(pool,tx)).result,'review')
  assert.equal((await callback(pool,tx)).status,200)
  assert.equal((await db.query("SELECT count(*)::int n FROM payments WHERE transaction_id=$1 AND outcome='needs_review' AND grow_make_review_reason='conversion_unavailable'",[tx])).rows[0].n,1)
  assert.equal((await db.query('SELECT status FROM conversion_checkouts WHERE learner_id=$1',[b.userId])).rows[0].status,'exception')
  assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1',[b.userId])).rows[0].n,0)
  assert.equal((await db.query('SELECT status FROM course_waitlist_entries WHERE id=$1',[b.entryId])).rows[0].status,'waiting')
 }
for(let n=2;n<6;n++){
  const b=batchRequests[n];request=b.request
  const mode=n%2?'expired':'cancelled',patch=n<4?{sum:'359'}:{statusCode:'1'}
  if(mode==='cancelled')await db.query("WITH authorized AS MATERIALIZED (SELECT set_config('conversion.command','authorized',true)) UPDATE waitlist_invitations SET status='cancelled' FROM authorized WHERE entry_id=$1",[b.entryId])
  else await db.query("WITH authorized AS MATERIALIZED (SELECT set_config('conversion.command','authorized',true)) UPDATE waitlist_invitations SET expires_at=now()-interval '1 second' FROM authorized WHERE entry_id=$1",[b.entryId])
  const tx='synthetic-mismatch-'+n
  const first=await callback(pool,tx,patch)
  assert.equal(first.result,'review');assert.equal(first.approval,false)
  assert.equal((await callback(pool,tx,patch)).status,200)
  assert.equal((await db.query('SELECT approval_eligible FROM payments WHERE transaction_id=$1',[tx])).rows[0].approval_eligible,false)
  assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1',[b.userId])).rows[0].n,0)
 }
 assert.equal(aCalls,1,'no Make A for revoked-authority amount/status reviews or duplicate reviews')
 assert.deepEqual(await protectedHash(),before)
 process.env.MASA_JOURNEY_ENABLED='true'
 assert.equal((await captureJourneyEmails(pool,8,'confirmation')).captured,1)
 assert.equal((await captureJourneyEmails(pool,8,'confirmation')).captured,0)
 assert.equal(Number((await db.query("SELECT evaluated_price_minor FROM payments WHERE transaction_id='synthetic-journey-transaction'")).rows[0].evaluated_price_minor),36000)
 const captures=await journeyCaptures()
 assert.equal(captures.filter(e=>e.kind==='opening').length,1)
 assert.equal(captures.filter(e=>e.kind==='confirmation').length,1)
 const {rows:[paidUser]}=await db.query('SELECT id FROM users WHERE email=$1',[email])
 assert.deepEqual(await masaPaymentStatus(pool,{id:paidUser.id,role:'learner'}),{state:'paid',paid:true,courseId:8})
 const learner=await payload.findByID({collection:'users',id:paidUser.id})
 assert.equal(learner.canPreviewDrafts,false)
 const accessible=await payload.find({collection:'courses',user:learner,overrideAccess:false,depth:0,where:{id:{equals:8}}})
 assert.deepEqual(accessible.docs.map(c=>c.id),[8],'ordinary paid learner can access the published course')
 assert.equal((await masaPaymentStatus(pool,null)).paid,false)
 assert.equal((await masaPaymentStatus(pool,{id:admin.id,role:'learner'})).paid,false)
 const restoration={commandId:randomUUID(),expectedRevision:Number((await db.query('SELECT revision FROM registration_offerings WHERE course_id=8')).rows[0].revision)}
 await assert.rejects(()=>restoreMasaJourney(pool,signed.id,8,restoration),/admin_required/)
 const retained=(await db.query('SELECT count(*)::int n FROM conversion_journal')).rows[0].n
 assert.deepEqual(await restoreMasaJourney(pool,admin.id,8,restoration),{courseId:8,restored:true})
 assert.deepEqual(await restoreMasaJourney(pool,admin.id,8,restoration),{courseId:8,restored:true})
 assert.deepEqual((await db.query('SELECT state,schedule_starts_at,schedule_ends_at,schedule_dates_announced FROM courses WHERE id=8')).rows[0],originalCourse)
 assert.equal((await db.query('SELECT mode FROM course_registration_policies WHERE course_id=8')).rows[0].mode,originalMode)
 assert.equal((await db.query('SELECT count(*)::int n FROM conversion_journal')).rows[0].n,retained+1)
 assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1',[signed.id])).rows[0].n,1)
 assert.deepEqual(await protectedHash(),before)
 // A second open/restore reuses the same retained cohort and fresh command IDs.
 const currentRevision=Number((await db.query('SELECT revision FROM registration_offerings WHERE course_id=8')).rows[0].revision)
 const second=await openMasaJourney(pool,admin.id,8,{...input,commandId:randomUUID(),expectedRevision:currentRevision})
 await restoreMasaJourney(pool,admin.id,8,{commandId:randomUUID(),expectedRevision:second.revision})
 assert.deepEqual((await db.query('SELECT state,schedule_starts_at,schedule_ends_at,schedule_dates_announced FROM courses WHERE id=8')).rows[0],originalCourse)
 assert.equal((await db.query('SELECT starts_at FROM course_cohorts WHERE id=$1',[cohort.id])).rows[0].starts_at,null)

 // Direct paid opening uses the existing Admin public plan, without journey-open.
 await db.query("UPDATE courses SET state='published',schedule_starts_at=$1,schedule_ends_at=$2,schedule_dates_announced=true WHERE id=8",[input.startsAt,input.endsAt])
 await db.query("WITH authorized AS MATERIALIZED (SELECT set_config('waitlist.command','authorized',true)) UPDATE course_cohorts SET starts_at=$1 FROM authorized WHERE id=$2",[input.startsAt,cohort.id])
 // The prior restore archives the offering; a fresh opening starts from closed.
 const rev=Number((await db.query('SELECT revision FROM registration_offerings WHERE course_id=8')).rows[0].revision)
 const closed=await execute(pool,8,admin.id,{action:'cancel',expectedRevision:rev,commandId:randomUUID()})
 const plan=await execute(pool,8,admin.id,{action:'save',priority:false,cohortId:cohort.id,expectedRevision:closed.revision,commandId:randomUUID()})
 const counts=async()=>(await db.query('SELECT (SELECT count(*)::int FROM waitlist_invitations) invitations,(SELECT count(*)::int FROM conversion_dispatches) dispatches')).rows[0]
 const countsBefore=await counts()
 const publicOpen=await execute(pool,8,admin.id,{action:'confirm',expectedRevision:plan.revision,commandId:randomUUID()})
 assert.equal(publicOpen.state,'public_open');assert.equal(publicOpen.priority,false)
 assert.equal(publicOpen.expires_at,null);assert.ok(publicOpen.public_opened_at)
 assert.deepEqual(await counts(),countsBefore,'direct public confirm creates no invitations or dispatches')
 process.env.REGISTRATION_OPEN='true'
 const publicEmail='new-public-google@example.invalid'
 assert.equal((await db.query('SELECT count(*)::int n FROM users WHERE email=$1',[publicEmail])).rows[0].n,0)
 const fresh=await identities.signIn({sub:'new-public-google-subject',email:publicEmail,email_verified:true},null,'/courses/masa-banishima/consent')
 assert.ok('id' in fresh);if(!('id' in fresh))throw Error('fresh public Google account failed')
 process.env.MASA_JOURNEY_ENABLED='true'
 const payment=await conversionConsent(pool,{id:fresh.id,role:'learner',disabled:false,_strategy:'google-learner-session'},{...consent,fields:{...consent.fields,email:publicEmail},requestId:randomUUID()},{config,send})
 assert.equal(payment.url,'https://sandbox.grow.link/synthetic')
 assert.equal(Number((await db.query('SELECT price_minor FROM checkout_intents WHERE learner_id=$1',[fresh.id])).rows[0].price_minor),36000)
 assert.equal((await db.query('SELECT count(*)::int n FROM course_waitlist_entries WHERE email_normalized=$1',[publicEmail])).rows[0].n,0)
 assert.deepEqual(await counts(),countsBefore)
 // New immutable consent revision stores a separate label without changing existing policy rows.
 const splitRevision=revision+'-split'
 await db.query("INSERT INTO offering_policies(key,kind,snapshot,approved_by,approval_reference,published_at) VALUES($1,'consent',$2,'synthetic','local split-label test',now())",[splitRevision,JSON.stringify({...simulationConsent,checkboxLabel:'Synthetic approved checkbox'})])
 await db.query('UPDATE courses SET landing_consent_revision=$1 WHERE id=8',[splitRevision])
 consent.revision=splitRevision
 // Partial coupons: real paid orchestration against this owned DB, with mocked Make only.
 const newAccount=async(tag:string)=>{
  const email=tag+'@example.invalid'
  const account=await identities.signIn({sub:tag,email,email_verified:true},null,'/courses/masa-banishima/consent')
  assert.ok('id'in account);if(!('id'in account))throw Error('account')
  return {id:account.id,email,user:{id:account.id,role:'learner',disabled:false,_strategy:'google-learner-session'}}
 }
 const accessCount=async(id:number)=>(await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1 AND course_id=8 AND revoked_at IS NULL',[id])).rows[0].n
 const sendPartial:typeof fetch=async(_url,options)=>{bCalls++;request=JSON.parse(String(options?.body));return Response.json({status:1,err:'',...request,...binding,paymentUrl:'https://sandbox.grow.link/synthetic'})}
 const partialConsent=async(account:Awaited<ReturnType<typeof newAccount>>,code:string)=>conversionConsent(pool,account.user,{...consent,fields:{...consent.fields,email:account.email,scholarshipCode:code},requestId:randomUUID()},{config,send:sendPartial})
 const contender1=await newAccount('coupon-contender-1'),contender2=await newAccount('coupon-contender-2')
 const {rows:[partial]}=await db.query("INSERT INTO coupons(code,course_id,max_uses,uses,active,final_price_minor) VALUES('TEST-ONE-ILS',8,1,0,true,100) RETURNING id")
 const claims=await Promise.allSettled([partialConsent(contender1,'TEST-ONE-ILS'),partialConsent(contender2,'TEST-ONE-ILS')])
 assert.equal(claims.filter(c=>c.status==='fulfilled').length,1,'one last-use checkout reservation under concurrency: '+claims.map(c=>c.status==='rejected'?String(c.reason):'fulfilled').join(','))
 const winner=claims[0].status==='fulfilled'?contender1:contender2
 const loser=winner.id===contender1.id?contender2:contender1
 const {rows:[discountIntent]}=await db.query('SELECT * FROM checkout_intents WHERE coupon_id=$1',[partial.id])
 assert.equal((await db.query('SELECT wording FROM course_consents WHERE id=$1',[discountIntent.consent_id])).rows[0].wording,simulationConsent.wording+'\n\nSynthetic approved checkbox')
 assert.equal(Number(discountIntent.price_minor),36000);assert.equal(Number(discountIntent.expected_amount_minor),100)
 assert.equal(Number(request.expectedAmountMinor),100)
 await assert.rejects(()=>db.query('UPDATE coupons SET max_uses=0 WHERE id=$1',[partial.id]),/reserved checkouts/)
 await assert.rejects(()=>db.query('UPDATE coupons SET final_price_minor=200 WHERE id=$1',[partial.id]),/checkouts are reserved/)
 await db.query('UPDATE coupons SET active=false WHERE id=$1',[partial.id])
 assert.equal(Number((await db.query('SELECT uses FROM coupons WHERE id=$1',[partial.id])).rows[0].uses),0,'reservation is not consumption')
 assert.match((claims.find(c=>c.status==='fulfilled') as PromiseFulfilledResult<{url:string}>).value.url,/consent\?intent=/)
 const discountRequest={...request}
 const notify=(patch:Record<string,unknown>={},approved=true,secret=discountRequest.notifyUrl.split('/').pop()!)=>processGrowMakeCallback(pool,{secret,body:Buffer.from(JSON.stringify({...fixture.body,data:{...fixture.body.data,sum:'1',customFields:{cField1:discountRequest.registrationId},transactionId:'synthetic-partial-coupon',...binding,...patch}})),contentType:'application/json',oversized:false},{transport:{aUrl:config.aUrl,headerSecret:config.headerSecret},send:async(_url,options)=>{
  assert.equal((options?.headers as Record<string,string>)['x-grow-make-secret'],config.headerSecret)
  assert.equal(await accessCount(winner.id),0,'no access before server approval')
  return Response.json({status:approved?'1':'0',err:approved?'':'synthetic failure'})
 }})
 assert.equal((await notify({},true,'f'.repeat(64))).status,404)
 assert.equal((await notify({},false)).status,503)
 assert.equal(await accessCount(winner.id),0)
 assert.equal(Number((await db.query('SELECT uses FROM coupons WHERE id=$1',[partial.id])).rows[0].uses),0)
 const notifications=await Promise.all([notify(),notify()])
 assert.deepEqual(notifications.map(r=>r.status),[200,200])
 assert.equal(await accessCount(winner.id),1)
 assert.equal((await notify()).result,'duplicate')
 assert.equal(Number((await db.query('SELECT uses FROM coupons WHERE id=$1',[partial.id])).rows[0].uses),1)
 assert.equal((await db.query('SELECT count(*)::int n FROM coupon_redemptions WHERE coupon_id=$1',[partial.id])).rows[0].n,1)
 const {rows:[discountPayment]}=await db.query("SELECT p.*,n.id enrollment_id FROM payments p JOIN enrollments n ON n.conversion_checkout_id=p.conversion_checkout_id WHERE p.transaction_id='synthetic-partial-coupon'")
 assert.equal(Number(discountPayment.sum),1);assert.equal(discountPayment.coupon_code,'TEST-ONE-ILS');assert.equal(discountPayment.discounted_payment,true);assert.equal(discountPayment.approval_outcome,'approved');assert.ok(discountPayment.enrollment_id)
 // Optional account restriction is matched to the authenticated account, including mixed case.
 const restricted=await newAccount('coupon-restricted')
 await db.query("INSERT INTO coupons(code,course_id,max_uses,active,final_price_minor,allowed_email) VALUES('TEST-RESTRICTED',8,1,true,100,$1)",[restricted.email.toUpperCase()])
 await assert.rejects(()=>partialConsent(loser,'TEST-RESTRICTED'),/coupon_unavailable/)
 assert.match((await partialConsent(restricted,'TEST-RESTRICTED')).url,/consent\?intent=/)
 for(const [code,extra] of [['TEST-INACTIVE','false,NULL'],['TEST-EXPIRED',"true,now()-interval '1 second'"]]){
  await db.query(`INSERT INTO coupons(code,course_id,max_uses,active,expires_at,final_price_minor) VALUES($1,8,1,${extra},100)`,[code])
  await assert.rejects(()=>partialConsent(loser,code),/coupon_unavailable/)
 }
 const full=await newAccount('coupon-full-scholarship')
 await db.query("INSERT INTO coupons(code,course_id,max_uses,active) VALUES('TEST-FULL-SCHOLARSHIP',8,1,true)")
 const bBefore=bCalls
 assert.match((await partialConsent(full,'TEST-FULL-SCHOLARSHIP')).url,/welcome$/)
 assert.equal(bCalls,bBefore,'100% scholarship still skips Grow')
 assert.equal(await accessCount(full.id),1)
 assert.equal(Number((await db.query("SELECT uses FROM coupons WHERE code='TEST-FULL-SCHOLARSHIP'")).rows[0].uses),1)
 // Wrong amount/process/reference/currency all fail closed against actual DB settlement.
 for(const [tag,patch] of [['amount',{sum:'0.99'}],['process',{paymentLinkProcessId:'other-course-link'}],['reference',{customFields:{cField1:'f'.repeat(32)}}],['currency',{currency:'USD'}]] as const){
  const account=await newAccount('coupon-reject-'+tag),code='TEST-REJECT-'+tag.toUpperCase()
  await db.query('INSERT INTO coupons(code,course_id,max_uses,active,final_price_minor) VALUES($1,8,1,true,100)',[code])
  await partialConsent(account,code)
  const r={...request}
  const rejected=await processGrowMakeCallback(pool,{secret:r.notifyUrl.split('/').pop()!,body:Buffer.from(JSON.stringify({...fixture.body,data:{...fixture.body.data,sum:'1',customFields:{cField1:r.registrationId},transactionId:'synthetic-reject-'+tag,...binding,...(patch as Record<string,unknown>)}})),contentType:'application/json',oversized:false},{transport:{aUrl:config.aUrl,headerSecret:config.headerSecret},send:async()=>{throw Error('rejected evidence must never approve')}})
  assert.equal(rejected.status,tag==='currency'?400:200);assert.equal(rejected.approval,tag==='currency'?undefined:false)
  assert.equal(await accessCount(account.id),0)
  assert.equal(Number((await db.query('SELECT uses FROM coupons WHERE code=$1',[code])).rows[0].uses),0)
 }
 // Reversible additive migration: use a new schema containing only owned synthetic legacy rows.
 const migration=await import('../migrations/20261231_150000_partial_paid_coupons.ts')
 const {PgDialect}=await import('drizzle-orm/pg-core'),dialect=new PgDialect(),migrationDb=await db.connect()
 try{
  await migrationDb.query('BEGIN')
  await migrationDb.query('CREATE SCHEMA synthetic_t146_migration; SET LOCAL search_path=synthetic_t146_migration; CREATE TABLE coupons(id serial PRIMARY KEY,course_id integer,max_uses integer DEFAULT 1,uses integer DEFAULT 0); CREATE TABLE checkout_intents(id uuid PRIMARY KEY,price_minor bigint,status text); CREATE TABLE payments(id serial PRIMARY KEY); INSERT INTO coupons DEFAULT VALUES; INSERT INTO payments DEFAULT VALUES;')
  const args={db:{execute:async(value:Parameters<typeof dialect.sqlToQuery>[0])=>migrationDb.query(dialect.sqlToQuery(value).sql)}} as never
  await migration.up(args);await migration.up(args)
  await migrationDb.query('INSERT INTO checkout_intents(id,price_minor,expected_amount_minor) VALUES($1,36000,100)',[randomUUID()])
  await migrationDb.query('SAVEPOINT invalid_amount')
  await assert.rejects(()=>migrationDb.query('INSERT INTO coupons(final_price_minor) VALUES(99)'),/coupons_final_price_valid/)
  await migrationDb.query('ROLLBACK TO SAVEPOINT invalid_amount')
  await migration.down(args)
  assert.equal((await migrationDb.query('SELECT count(*)::int n FROM coupons')).rows[0].n,1)
  assert.equal((await migrationDb.query('SELECT count(*)::int n FROM payments')).rows[0].n,1)
  assert.equal((await migrationDb.query("SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='synthetic_t146_migration' AND column_name='expected_amount_minor'")).rows[0].n,0)
  await migration.up(args)
  console.log('PASS additive migration up/up/down/up and minimum constraint preserve synthetic legacy rows')
 }finally{await migrationDb.query('ROLLBACK');migrationDb.release()}
 console.log('PASS partial coupon: concurrent last reservation; 100-agorot intent/request; approval failure grants no access/use; token binding; concurrent/replayed approved notifications enroll and consume once; actual amount/coupon/Admin flag; normalized account restriction; inactive/expiry; full scholarship unchanged')
 console.log('PASS direct public Admin save(priority=false)/confirm: no window/invitations/dispatches; NEW verified Google identity with REGISTRATION_OPEN=true reaches Grow/Make at 360 ILS without waitlist')
 console.log('PASS second open/restore reuses the retained cohort without deleting prior evidence')
 console.log('PASS Staging restoration: original draft/dates/cohort date/waitlist mode; Admin-only/idempotent; readiness revoked; retained journal/payment/enrollment residue')
 console.log('PASS preregistration BEFORE readiness receives date capture; duplicate/revoke gate; confirmation capture; stored paid state; reviewed publication')
 console.log('PASS terminal settlement preserved and all revoked-authority review/duplicate acknowledgments denied; stale-price race; cancelled/expired first-receipt evidence with no enrollment; invalid phone rollback/correction; seven invited learners independent budgets; concurrent opening/callback lock ordering; existing restored Masa8: default-off + Admin/CSRF/origin denial; manual date+opening replay; invited-only first OAuth account with general registration closed; mocked B committed without locks; refresh once; callback A once; payment+enrollment+waitlist conversion atomic/idempotent; protected CMS/user4/templates unchanged')
}finally{globalThis.fetch=originalFetch;await payload.destroy()}
