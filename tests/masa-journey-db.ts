/** Disposable newest-Staging restore; unix socket + no network, mocked Make only. */
import assert from 'node:assert/strict'
import {networkInterfaces} from 'node:os'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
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
assert.equal(process.env.T135_SOCKET,'/srv/codex/projects/kod-t135-build-work/tmp/pgsocket')
const db=new pg.Pool({host:process.env.T135_SOCKET,database:'task135',user:'postgres'}),pool=db as unknown as Pool
const config={paymentHost:'sandbox.grow.link',environment:'sandbox' as const,bUrl:'https://hook.eu1.make.com/synthetic-b',aUrl:'https://hook.eu1.make.com/synthetic-a',headerSecret:'local-only-test-header-00000000000000',notifyOrigin:'https://example.invalid',creationEnabled:true,requireMobile:true}
const fixture=JSON.parse(await readFile(new URL('../docs/specs/fixtures/sandbox-callback-proof130a.json',import.meta.url),'utf8'))
try{
 const protectedHash=async()=>(await db.query(`SELECT (SELECT md5(jsonb_agg(c ORDER BY id)::text) FROM courses c WHERE id<>8) courses,(SELECT md5(to_jsonb(u)::text) FROM users u WHERE id=4) user4,(SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t) templates`)).rows[0]
 const before=await protectedHash()
 const {rows:[admin]}=await db.query("SELECT id FROM users WHERE role='admin' AND NOT disabled ORDER BY id LIMIT 1")
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 const {rows:[cohort]}=await db.query("INSERT INTO course_cohorts(course_id,key,label) VALUES(8,'synthetic-journey','TEST journey') RETURNING id")
 const email='journey-invited@example.invalid',revision='synthetic-journey-approved-reuse'
 const {rows:[entry]}=await db.query("INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,first_source,requested_at,status_changed_at,request_wording_version) VALUES(8,'Synthetic Journey',$1,'direct',now(),now(),'synthetic-journey') RETURNING id",[email])
 await db.query("INSERT INTO offering_policies(key,kind,snapshot,approved_by,approval_reference,published_at) VALUES($1,'consent',$2,'synthetic','local proof approved source reuse',now())",[revision,JSON.stringify(simulationConsent)])
 await db.query("UPDATE courses SET commerce_price_minor=36000,commerce_registration_mode='open',landing_enabled=true,landing_published=true,landing_consent_revision=$1,commerce_verification_policy='intentRequired' WHERE id=8",[revision])
 const input={commandId:randomUUID(),expectedRevision:0,cohortId:cohort.id,startsAt:'2027-02-01T08:00:00Z',endsAt:'2027-02-02T08:00:00Z'}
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
 const opened=await openMasaJourney(pool,admin.id,8,input)
 assert.equal(opened.invitations,1)
 assert.deepEqual(JSON.parse(JSON.stringify(await openMasaJourney(pool,admin.id,8,input))),JSON.parse(JSON.stringify(opened)))
 assert.equal((await db.query('SELECT schedule_starts_at FROM courses WHERE id=8')).rows[0].schedule_starts_at.toISOString(),input.startsAt.replace('Z','.000Z'))
 assert.equal(await invitedMasaIdentity(db,{email,email_verified:true},'/courses/masa-banishima/consent'),true)
 assert.equal(await invitedMasaIdentity(db,{email:'stranger@example.invalid',email_verified:true},'/courses/masa-banishima/consent'),false)
 const identities=store({db:{pool}} as never)
 assert.deepEqual(await identities.signIn({sub:'synthetic-stranger',email:'stranger@example.invalid',email_verified:true},null,'/courses/masa-banishima/consent'),{reason:'unknown_email'})
 const signed=await identities.signIn({sub:'synthetic-journey',email,email_verified:true},null,'/courses/masa-banishima/consent')
 assert.ok('id' in signed);if(!('id'in signed))throw Error('sign in failed')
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
 assert.equal((await conversionConsent(pool,user,consent,{config,send})).url,'https://sandbox.grow.link/synthetic')
 assert.equal((await conversionConsent(pool,user,consent,{config,send})).url,'https://sandbox.grow.link/synthetic');assert.equal(bCalls,1)
 const callback=()=>processGrowMakeCallback(pool,{secret:request.notifyUrl.split('/').pop()!,body:Buffer.from(JSON.stringify({...fixture.body,data:{...fixture.body.data,customFields:{cField1:request.registrationId},transactionId:'synthetic-journey-transaction',...binding}})),contentType:'application/json',oversized:false},{transport:{aUrl:config.aUrl,headerSecret:config.headerSecret},send:async()=>{aCalls++;return Response.json({status:'1',err:''})}})
 await assert.rejects(()=>conversionConsent(pool,user,{...consent,fields:{...consent.fields,phone:'0501111111'}},{config,send}),/request_replay_conflict/)
 assert.equal(bCalls,1)
 // A paid outstanding link still settles when only the new creation switch is off.
 delete process.env.MASA_JOURNEY_ENABLED
 assert.equal((await callback()).status,200)
 assert.equal((await callback()).status,200)
 assert.equal(aCalls,1)
 assert.equal((await db.query('SELECT status FROM course_waitlist_entries WHERE id=$1',[entry.id])).rows[0].status,'converted')
 assert.equal((await db.query('SELECT status FROM conversion_checkouts WHERE learner_id=$1',[signed.id])).rows[0].status,'settled')
 assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1 AND course_id=8',[signed.id])).rows[0].n,1)
 assert.equal((await db.query("SELECT count(*)::int n FROM course_waitlist_status_events WHERE entry_id=$1 AND to_status='converted'",[entry.id])).rows[0].n,1)
 assert.deepEqual(await protectedHash(),before)
 console.log('PASS existing restored Masa8: default-off + Admin/CSRF/origin denial; manual date+opening replay; invited-only first OAuth account with general registration closed; mocked B committed without locks; refresh once; callback A once; payment+enrollment+waitlist conversion atomic/idempotent; protected CMS/user4/templates unchanged')
}finally{await db.end()}
