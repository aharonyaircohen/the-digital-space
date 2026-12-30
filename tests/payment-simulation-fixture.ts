import type {User} from '../payload-types'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config'
import {safetyWording,safetyWordingVersion} from '../landing/site.ts'
import {marketingOptInWording,marketingOptInVersion} from '../landing/marketing-opt-in.ts'
import {startSimulation,finishSimulation} from '../simulation/service.ts'
import {readOffering} from '../offering/store.ts'
import {resolveCourseOffering,paymentScheduleClosed} from '../offering/domain.ts'
import {claimCheckout} from '../conversion/checkout.ts'
import {intakeGrow} from '../grow/intake.ts'
import {randomUUID} from 'node:crypto'
const u=new URL(process.env.DATABASE_URL||'')
assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'55519');assert.match(u.pathname,/^\/task119(?:_[a-z0-9]+)?$/);assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false');assert.equal(process.env.WAITLIST_CONVERSION_ENABLED,'false')
const payload=await getPayload({config}),db=payload.db.pool
const originalFetch=globalThis.fetch
// Any outbound HTTP from intake/settlement fails this integration proof.
globalThis.fetch=async()=>{throw new Error('No external network permitted in payment simulation proof')}
try{
 assert.equal((await payload.count({collection:'users'})).totalDocs,0,'fresh disposable database required')
 const admin=await payload.create({collection:'users',data:{email:'admin@example.invalid',name:'Local Admin',password:'local-task119-proof-only',role:'admin',testUser:true,disabled:false}})
 const policy=await payload.create({collection:'offering-policies',user:admin,overrideAccess:false,data:{key:'task119-approved',kind:'consent',snapshot:{wording:safetyWording,wordingVersion:safetyWordingVersion,marketingWording:marketingOptInWording,marketingWordingVersion:marketingOptInVersion},approvalReference:'Local fixture reusing existing approved source'}})
 const course=await payload.create({collection:'courses',data:{title:'מסע בנשימה',slug:'masa-banishima',format:'document',state:'draft',commerce:{priceMinor:52000,currency:'ILS',growPageUrl:'https://pay.grow.link/local-proof',growPageId:'local-proof',registrationMode:'open'},landing:{enabled:true,published:true,consentRevision:policy.key},schedule:{paymentRequiresDates:true,datesAnnounced:false}}})
 const users:User[]=[]
 for(let i=0;i<14;i++)users.push(await payload.create({collection:'users',data:{email:`test${i}@example.invalid`,name:'Local Test',password:'local-task119-proof-only',role:'learner',testUser:i!==13,disabled:false}}))
 const fields=(i:number)=>({firstName:'Local',lastName:'Test',email:users[i].email,phone:null,scholarshipCode:null,marketingOptIn:false})
 const start=(i:number)=>startSimulation(db,users[i],{fields:fields(i),revision:policy.key,ip:'proof-'+i})
 const access=async(i:number)=>Number((await db.query('SELECT count(*) n FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[users[i].id,course.id])).rows[0].n)
 const before=(await readOffering(db,'masa-banishima'))!
 assert.equal(paymentScheduleClosed(before),true);assert.equal(resolveCourseOffering(before).checkoutReady,false)
 await assert.rejects(()=>start(13),/test_learner/)
 await assert.rejects(()=>startSimulation(db,null,{fields:fields(0),revision:policy.key,ip:'anonymous'}),/test_learner/)
 const failed=await start(0);assert.equal(await access(0),0)
 await assert.rejects(()=>finishSimulation(db,users[1],failed.intentId,'success'),/unavailable/)
 assert.equal(await finishSimulation(db,users[0],failed.intentId,'failure'),'not_paid');assert.equal(await access(0),0)
 assert.equal(await finishSimulation(db,users[0],failed.intentId,'success'),'not_paid');assert.equal(await access(0),0)
 const success=await start(1);const results=await Promise.all([finishSimulation(db,users[1],success.intentId,'success'),finishSimulation(db,users[1],success.intentId,'failure')]);assert.ok(results.every(x=>x==='enrolled'));assert.equal(await access(1),1)
 const expired=await start(2);const clock=Date.now;try{Date.now=()=>clock()+31*60*1000;await assert.rejects(()=>finishSimulation(db,users[2],expired.intentId,'success'),/unavailable/)}finally{Date.now=clock}assert.equal(await access(2),0)
 assert.equal((await db.query("SELECT count(*)::int n FROM payments WHERE provider='simulation'")).rows[0].n,2)
 // Force both settlement transactions past the initial identity read together.
 // Before the lock-order fix, shared learner locks followed by intent locking
 // allowed a loser to retain a lock needed by the winner's enrollment update.
 const concurrent=await start(2)
 let reads=0,releaseBarrier:()=>void=()=>{}
 const barrier=new Promise<void>(resolve=>{releaseBarrier=resolve})
 const concurrentPool={query:db.query.bind(db),connect:async()=>{
  const c=await db.connect();return {query:async(sql:string,args:unknown[])=>{
   const result=await c.query(sql,args)
   if(sql.startsWith('SELECT id,email FROM users')&&!sql.includes('FOR UPDATE')){reads++;if(reads===2)releaseBarrier();await barrier}
   return result
  },release:()=>c.release()}
 }}
 const concurrentResults=await Promise.all([finishSimulation(concurrentPool as unknown as typeof db,users[2],concurrent.intentId,'success'),finishSimulation(concurrentPool as unknown as typeof db,users[2],concurrent.intentId,'success')])
 assert.deepEqual(concurrentResults,['enrolled','enrolled']);assert.equal(await access(2),1)
 console.log('PASS barrier-controlled same-learner concurrent settlement: one grant, two terminal outcomes, no deadlock')
 console.log('PASS normal success/failure, conflicting concurrent replay, identity, test-only policy, expiry, no external HTTP, simulated marker')
 // The browser fixture begins with genuine waitlist entries and active invitations.
 process.env.WAITLIST_CONVERSION_ENABLED='true'
 await db.query('BEGIN')
 let offering
 try{
 await db.query("SELECT set_config('conversion.command','authorized',true),set_config('waitlist.command','authorized',true)")
 offering=(await db.query("INSERT INTO registration_offerings(course_id,state,priority,capacity,starts_at,expires_at) VALUES($1,'priority_open',true,NULL,now(),now()+interval '48 hours') RETURNING id",[course.id])).rows[0]
 for(let i=3;i<13;i++){
  const entry=(await db.query("INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES($1,'Local Test',$2,'notified','course_page',now(),now(),'approved-opening-reminder-v1') RETURNING id",[course.id,users[i].email])).rows[0]
  await db.query("INSERT INTO waitlist_invitations(entry_id,offering_id,opening_revision,expires_at,status) SELECT $1,id,opening_revision,expires_at,'active' FROM registration_offerings WHERE id=$2",[entry.id,offering.id])
 }
 await db.query('COMMIT')
 }catch(error){await db.query('ROLLBACK');throw error}
 await assert.rejects(()=>claimCheckout(db,course.id,{...users[3],_strategy:'google-learner-session'},{requestId:randomUUID(),payload:{}}),'ordinary conversion keeps missing-date gate')
 const conversionFailure=await start(3);assert.equal(await finishSimulation(db,users[3],conversionFailure.intentId,'failure'),'not_paid');assert.equal(await access(3),0)
 assert.equal((await db.query('SELECT status FROM course_waitlist_entries WHERE email_normalized=$1',[users[3].email])).rows[0].status,'notified')
 const converted=await start(4);assert.equal(await finishSimulation(db,users[4],converted.intentId,'success'),'enrolled');assert.equal(await access(4),1)
 assert.equal((await db.query('SELECT status FROM course_waitlist_entries WHERE email_normalized=$1',[users[4].email])).rows[0].status,'converted')
 assert.equal((await db.query('SELECT status FROM conversion_checkouts WHERE id=$1',[converted.intentId])).rows[0].status,'settled')
 const rollback=await start(3)
 const wrapper={query:db.query.bind(db),connect:async()=>{const c=await db.connect();return {query:(sql:string,args:unknown[])=>{if(sql.startsWith('INSERT INTO conversion_journal')&&args?.[1]==='checkout_settled')throw Error('injected settlement failure');return c.query(sql,args)},release:()=>c.release()}}}
 await assert.rejects(()=>finishSimulation(wrapper as unknown as typeof db,users[3],rollback.intentId,'success'),/injected/);assert.equal(await access(3),0)
 assert.equal((await db.query('SELECT status FROM checkout_intents WHERE id=$1',[rollback.intentId])).rows[0].status,'created')
 assert.equal((await readOffering(db,'masa-banishima'))?.schedule?.paymentRequiresDates,true)
 assert.equal((await db.query("SELECT count(*)::int n FROM domain_events WHERE type='grow_approve_transaction'")).rows[0].n,0)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_sends')).rows[0].n,0)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_test_sends')).rows[0].n,0)
 process.env.APP_ENV='production';await assert.rejects(()=>finishSimulation(db,users[4],converted.intentId,'success'),/disabled/);process.env.APP_ENV='local'
 // Real webhook intake remains unable to use browser-supplied simulation correlation.
 assert.equal(await intakeGrow(db,'not-a-token',new TextEncoder().encode('{}'),'application/json'),'not_found')
 await writeFile(process.env.TASK119_FIXTURES!,JSON.stringify({courseId:course.id,policy:policy.key,users:users.slice(5,13).map(x=>({id:x.id,email:x.email,password:'local-task119-proof-only'})),integration:'PASS'}))
 console.log('PASS conversion success/failure, invitation settlement, waitlist status, rollback atomicity, production direct-call rejection, zero approval/email sends, original date gate preserved')
}finally{globalThis.fetch=originalFetch;await payload.destroy()}
