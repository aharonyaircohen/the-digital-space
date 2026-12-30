import type {User} from '../payload-types'
/** Local-only integration against a migrated staging restore or an empty CI DB. */
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config'
import {startSimulation,finishSimulation} from '../simulation/service.ts'
import {simulationConsentRevision} from '../simulation/prerequisites.ts'
import {readOffering} from '../offering/store.ts'
import {resolveCourseOffering} from '../offering/domain.ts'
import {intakeGrow} from '../grow/intake.ts'
const u=new URL(process.env.DATABASE_URL||'')
assert.equal(u.hostname,'127.0.0.1');assert.equal(u.port,'55519');assert.match(u.pathname,/^\/task119(?:_[a-z0-9]+)?$/)
assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false');assert.equal(process.env.WAITLIST_CONVERSION_ENABLED,'false')
const payload=await getPayload({config}),db=payload.db.pool,run=randomBytes(16).toString('hex')
const originalFetch=globalThis.fetch
globalThis.fetch=async()=>{throw new Error('No external network permitted')}
try{
 let course=await readOffering(db,'masa-banishima')
 if(!course){
  await payload.create({collection:'courses',data:{title:'Masa integration fixture',slug:'masa-banishima',format:'document',state:'draft',commerce:{registrationMode:'closed'},schedule:{paymentRequiresDates:true}}})
  course=await readOffering(db,'masa-banishima')
 }
 assert.ok(course)
 const snapshot=async()=>JSON.stringify((await db.query(`SELECT to_jsonb(c) course,(SELECT jsonb_agg(p) FROM course_registration_policies p WHERE p.course_id=c.id) policy,
 (SELECT jsonb_agg(w) FROM course_waitlist_configurations w WHERE w.course_id=c.id) config,
 (SELECT jsonb_agg(o) FROM registration_offerings o WHERE o.course_id=c.id) offerings FROM courses c WHERE c.id=$1`,[course.id])).rows)
 const before=await snapshot()
 const protectedTables=['users','enrollments','payments','course_waitlist_entries','course_consents','coupons','coupon_redemptions']
 const priorBounds=await Promise.all(protectedTables.map(async table=>Number((await db.query(`SELECT coalesce(max(id),0) id FROM ${table}`)).rows[0].id)))
 const existingSnapshot=async()=>Promise.all(protectedTables.map(async(table,index)=>(await db.query(`SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY id)::text,'[]')) hash FROM ${table} t WHERE id<=$1`,[priorBounds[index]])).rows[0].hash))
 const protectedBefore=await existingSnapshot()
 const counts=async()=> (await db.query(`SELECT (SELECT count(*) FROM email_sends)::int sends,(SELECT count(*) FROM email_test_sends)::int tests,
 (SELECT count(*) FROM domain_events WHERE type='grow_approve_transaction')::int approvals`)).rows[0]
 const countsBefore=await counts()
 if((await payload.count({collection:'users'})).totalDocs===0)await payload.create({collection:'users',data:{email:`t119-admin-${run}@example.invalid`,name:'Local CI Admin',password:'task119-local-fixture-only',role:'admin',testUser:false,disabled:false}})
 const users:User[]=[]
 for(let i=0;users.length<12;i++){
  const user=await payload.create({collection:'users',data:{email:`t119-${run}-${i}@example.invalid`,name:'Synthetic Test',password:'task119-local-fixture-only',role:'learner',testUser:users.length!==11,disabled:false}})
  if(user.id!==4)users.push(user) // Never exercise a protected learner ID, including empty CI DBs.
 }
 const fields=(i:number)=>({firstName:'Synthetic',lastName:'Test',email:users[i].email,phone:null,scholarshipCode:null,marketingOptIn:false})
 const start=(i:number,journey:'normal'|'conversion'='normal')=>startSimulation(db,users[i],{fields:fields(i),revision:simulationConsentRevision,ip:'proof',journey})
 const access=async(i:number)=>Number((await db.query('SELECT count(*) n FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[users[i].id,course.id])).rows[0].n)
 await assert.rejects(()=>start(11),/test_learner/)
 await assert.rejects(()=>startSimulation(db,null,{fields:fields(0),revision:simulationConsentRevision,ip:'anonymous'}),/test_learner/)
 for(const journey of ['normal','conversion'] as const){
  const i=journey==='normal'?0:2
  const failure=await start(i,journey)
  await assert.rejects(()=>finishSimulation(db,users[i+1],failure.intentId,'success'),/provenance|unavailable/)
  assert.equal(await finishSimulation(db,users[i],failure.intentId,'failure'),'not_paid');assert.equal(await access(i),0)
  assert.equal(await finishSimulation(db,users[i],failure.intentId,'success'),'not_paid')
  const success=await start(i+1,journey)
  const results=await Promise.all([finishSimulation(db,users[i+1],success.intentId,'success'),finishSimulation(db,users[i+1],success.intentId,'success')])
  assert.deepEqual(results,['enrolled','enrolled']);assert.equal(await finishSimulation(db,users[i+1],success.intentId,'failure'),'enrolled');assert.equal(await access(i+1),1)
  const {rows:[intent]}=await db.query('SELECT price_minor,currency FROM checkout_intents WHERE id=$1',[success.intentId]);assert.equal(Number(intent.price_minor),36000);assert.equal(intent.currency,'ILS')
  const evidence=(await db.query('SELECT provider,grow_make_reference FROM checkout_intents WHERE id=$1',[success.intentId])).rows[0];assert.equal(evidence.provider,null);if(process.env.GROW_MAKE_PAYMENTS_ENABLED==='true')assert.match(evidence.grow_make_reference,/^[a-f0-9]{32}$/);else assert.equal(evidence.grow_make_reference,null)
  if(journey==='conversion'){
   assert.equal((await db.query('SELECT status FROM course_waitlist_entries WHERE email_normalized=$1',[users[i+1].email])).rows[0].status,'converted')
   assert.equal((await db.query('SELECT invitation_status FROM payment_simulation_checkouts WHERE id=$1',[success.intentId])).rows[0].invitation_status,'redeemed')
  }
 }
 if(process.env.GROW_MAKE_PAYMENTS_ENABLED==='true'){
  const approval=await start(6)
  assert.equal(await finishSimulation(db,users[6],approval.intentId,'success',{approvalFailure:true}),'enrolled')
  const receipt=async()=>(await db.query("SELECT p.approval_outcome,p.approval_attempts FROM payments p JOIN checkout_intents i ON i.payment_id=p.id WHERE i.id=$1 AND p.provider='simulation'",[approval.intentId])).rows[0]
  assert.deepEqual(await receipt(),{approval_outcome:'failed',approval_attempts:1});assert.equal(await access(6),1)
  assert.equal(await finishSimulation(db,users[6],approval.intentId,'success'),'enrolled')
  assert.deepEqual(await receipt(),{approval_outcome:'approved',approval_attempts:2});assert.equal(await access(6),1)
 }
 const rollback=await start(2,'conversion')
 const wrapper={query:db.query.bind(db),connect:async()=>{const c=await db.connect();return {query:(sql:string,args:unknown[])=>{if(sql.startsWith('UPDATE payment_simulation_checkouts SET status=\'settled\''))throw Error('injected settlement failure');return c.query(sql,args)},release:()=>c.release()}}}
 await assert.rejects(()=>finishSimulation(wrapper as unknown as typeof db,users[2],rollback.intentId,'success'),/injected/)
 assert.equal(await access(2),0)
 assert.equal((await db.query('SELECT status FROM checkout_intents WHERE id=$1',[rollback.intentId])).rows[0].status,'created')
 const expired=await start(4,'conversion'),clock=Date.now
 try{Date.now=()=>clock()+31*60*1000;await assert.rejects(()=>finishSimulation(db,users[4],expired.intentId,'success'),/unavailable/)}finally{Date.now=clock}
 const pending=await start(5)
 process.env.APP_ENV='production';await assert.rejects(()=>finishSimulation(db,users[5],pending.intentId,'success'),/disabled/);process.env.APP_ENV='local'
 assert.equal(await intakeGrow(db,'not-a-token',new TextEncoder().encode('{}'),'application/json'),'not_found')
 assert.equal(await snapshot(),before,'public course, waitlist and registration unchanged')
 assert.deepEqual(await existingSnapshot(),protectedBefore,'all pre-existing users (including 4), enrollments, payments, waitlist, consents and coupons unchanged')
 assert.deepEqual(await counts(),countsBefore)
 assert.equal(resolveCourseOffering((await readOffering(db,'masa-banishima'))!).checkoutReady,false)
 await writeFile(process.env.TASK119_FIXTURES!,JSON.stringify({courseId:course.id,policy:simulationConsentRevision,run,integration:'PASS'}))
 console.log('Grow/Make contract mode: '+(process.env.GROW_MAKE_PAYMENTS_ENABLED==='true'?'on':'off'));
 console.log('PASS normal/conversion success/failure; 360 ILS; flag=false; public isolation; identity; replay/concurrency; expiry; atomic rollback; prod denial; no Grow/email; existing course and all pre-existing learner/evidence rows retained unchanged')
}finally{globalThis.fetch=originalFetch;await payload.destroy()}
