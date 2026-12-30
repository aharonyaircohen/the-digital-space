import {restoreMasaJourney} from '../journey/restore.ts'
/** Disposable newest-Staging restore; unix socket + no network, mocked Make only. */
import {syntheticMasaLogin} from '../journey/synthetic-login.ts'
import {journeyEndpoints} from '../journey/endpoints.ts'
import {captureJourneyEmails,journeyCaptures} from '../journey/capture.ts'
import {masaOperate} from '../emails/readiness/operations.ts'
import {masaPaymentStatus} from '../journey/status.ts'
import assert from 'node:assert/strict'
import {networkInterfaces} from 'node:os'
import {randomUUID} from 'node:crypto'
import {readFile,mkdtemp} from 'node:fs/promises'
import pg from 'pg'
import {openMasaJourney} from '../journey/open.ts'
import {invitedMasaIdentity} from '../journey/invitation.ts'
import {conversionConsent} from '../conversion/public-checkout.ts'
import {processGrowMakeCallback} from '../offering/grow-make.ts'
import {simulationConsent} from '../simulation/prerequisites.ts'
import {store} from '../auth/google-store.ts'
import {conversionEndpoints} from '../conversion/endpoints.ts'
import {csrfToken} from '../offering/request.ts'
import type {Pool} from '../database/transaction.ts'
assert.ok(Object.values(networkInterfaces()).flat().every(a=>!a||a.internal))
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
assert.match(process.env.T135_SOCKET||'',/^\/srv\/codex\/projects\/kod-t135-[a-z0-9-]+-work\/tmp\/pgsocket$/)
const db=new pg.Pool({host:process.env.T135_SOCKET,database:'task135',user:'postgres'}),pool=db as unknown as Pool
const config={paymentHost:'sandbox.grow.link',environment:'sandbox' as const,bUrl:'https://hook.eu1.make.com/synthetic-b',aUrl:'https://hook.eu1.make.com/synthetic-a',headerSecret:'local-only-test-header-00000000000000',notifyOrigin:'https://example.invalid',creationEnabled:true,requireMobile:true}
const fixture=JSON.parse(await readFile(new URL('../docs/specs/fixtures/sandbox-callback-proof130a.json',import.meta.url),'utf8'))
try{
 const protectedHash=async()=>(await db.query(`SELECT (SELECT md5(jsonb_agg(c ORDER BY id)::text) FROM courses c WHERE id<>8) courses,(SELECT md5(to_jsonb(u)::text) FROM users u WHERE id=4) user4,(SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t) templates`)).rows[0]
 const before=await protectedHash()
 const originalCourse=(await db.query('SELECT state,schedule_starts_at,schedule_ends_at,schedule_dates_announced FROM courses WHERE id=8')).rows[0]
 const originalMode=(await db.query('SELECT mode FROM course_registration_policies WHERE course_id=8')).rows[0].mode
 const {rows:[admin]}=await db.query("SELECT id FROM users WHERE role='admin' AND NOT disabled ORDER BY id LIMIT 1")
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 const {rows:[cohort]}=await db.query("INSERT INTO course_cohorts(course_id,key,label) VALUES(8,'synthetic-journey','TEST journey') RETURNING id")
 const email='journey-invited@example.com',revision='synthetic-journey-approved-reuse'
 const {rows:[entry]}=await db.query("INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,first_source,requested_at,status_changed_at,request_wording_version) VALUES(8,'Synthetic Journey',$1,'direct',now(),now(),'synthetic-journey') RETURNING id",[email])
 await db.query("INSERT INTO offering_policies(key,kind,snapshot,approved_by,approval_reference,published_at) VALUES($1,'consent',$2,'synthetic','local proof approved source reuse',now())",[revision,JSON.stringify(simulationConsent)])
 await db.query("UPDATE courses SET commerce_price_minor=36000,commerce_registration_mode='open',landing_enabled=true,landing_published=true,landing_consent_revision=$1,commerce_verification_policy='intentRequired' WHERE id=8",[revision])
 const input={commandId:randomUUID(),expectedRevision:0,cohortId:cohort.id,startsAt:'2027-02-01T08:00:00Z',endsAt:'2027-02-02T08:00:00Z',publishReviewedCourse:true}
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
 assert.equal((await db.query('SELECT state FROM courses WHERE id=8')).rows[0].state,'published')
 process.env.APP_ENV='staging';process.env.EMAIL_CAPTURE_DIR=await mkdtemp(process.env.T135_SOCKET!.replace(/pgsocket$/,'capture-'))
 assert.equal((await captureJourneyEmails(pool,8,'opening')).blocked,'readiness')
 await masaOperate(pool,cohort.id,admin.id,{action:'approve'})
 const {rows:[ordering]}=await db.query('SELECT e.requested_at<r.approved_at AS before FROM course_waitlist_entries e CROSS JOIN cohort_email_readiness r WHERE e.id=$1 AND r.cohort_id=$2 AND r.invalidated_at IS NULL',[entry.id,cohort.id])
 assert.equal(ordering.before,true)
 assert.equal((await captureJourneyEmails(pool,8,'opening')).captured,1)
 assert.equal((await captureJourneyEmails(pool,8,'opening')).captured,0)
 assert.equal((await journeyCaptures()).length,1)
 assert.match((await journeyCaptures())[0].text,/1 February 2027/)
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
  if(mode==='cancelled')await db.query("UPDATE waitlist_invitations SET status='cancelled' WHERE entry_id=$1",[b.entryId])
  else await db.query("UPDATE waitlist_invitations SET expires_at=now()-interval '1 second' WHERE entry_id=$1",[b.entryId])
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
  if(mode==='cancelled')await db.query("UPDATE waitlist_invitations SET status='cancelled' WHERE entry_id=$1",[b.entryId])
  else await db.query("UPDATE waitlist_invitations SET expires_at=now()-interval '1 second' WHERE entry_id=$1",[b.entryId])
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
 assert.equal((await masaPaymentStatus(pool,{id:paidUser.id,role:'learner'})).paid,true)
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
 console.log('PASS Staging restoration: original draft/dates/cohort date/waitlist mode; Admin-only/idempotent; readiness revoked; retained journal/payment/enrollment residue')
 console.log('PASS preregistration BEFORE readiness receives date capture; duplicate/revoke gate; confirmation capture; stored paid state; reviewed publication')
 console.log('PASS terminal settlement preserved and all revoked-authority review/duplicate acknowledgments denied; stale-price race; cancelled/expired first-receipt evidence with no enrollment; invalid phone rollback/correction; seven invited learners independent budgets; concurrent opening/callback lock ordering; existing restored Masa8: default-off + Admin/CSRF/origin denial; manual date+opening replay; invited-only first OAuth account with general registration closed; mocked B committed without locks; refresh once; callback A once; payment+enrollment+waitlist conversion atomic/idempotent; protected CMS/user4/templates unchanged')
}finally{await db.end()}
