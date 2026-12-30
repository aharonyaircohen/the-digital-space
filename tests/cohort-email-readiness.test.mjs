import assert from 'node:assert/strict'
import test from 'node:test'
import {validReadiness} from '../emails/readiness/policy.ts'
import {conversionCohortReady} from '../emails/readiness/store.ts'
import {readEmailPolicy,isEmailDeliveryAllowed} from '../emails/policy.ts'
import {dispatchBatch} from '../conversion/dispatch.ts'
import {activationReady} from '../waitlist/policy.ts'
const now=new Date('2026-12-30T12:00:00Z'),start=new Date('2027-01-17T17:00:00Z')
const ready={courseSlug:'masa-banishima',cohortStartsAt:start,courseStartsAt:start,approvedStartsAt:start,
 approvedAt:now,approvedByActiveAdmin:true,invalidatedAt:null}
test('Masa readiness requires every date and approval condition but permits pre-opening notices',()=>{
 assert.equal(validReadiness(ready,now),true)
 for(const field of ['cohortStartsAt','courseStartsAt','approvedStartsAt','approvedAt']){
  for(const date of [null,new Date('invalid')])assert.equal(validReadiness({...ready,[field]:date},now),false,field)
 }
 for(const patch of [{courseSlug:'chronic-dehydration'},{courseSlug:'other'},{approvedByActiveAdmin:false},
  {approvedAt:new Date(+now+1)},{courseStartsAt:new Date(+start+1)},{approvedStartsAt:new Date(+start-1)},
  {invalidatedAt:now}])assert.equal(validReadiness({...ready,...patch},now),false)
})
test('conversion gate denies missing course/cohort/evidence; binds the exact cohort and locks final authority',async()=>{
 const calls=[]
 const db=(course,rows=[])=>({query:async(sql,args)=>{calls.push({sql,args});return {rows:sql==='SELECT slug FROM courses WHERE id=$1'?course?[{slug:course}]:[]:rows}}})
 assert.equal(await conversionCohortReady(db(null),8,7),false)
 assert.equal(await conversionCohortReady(db('other'),8,null),true,'extra gate has no unrelated-course activation')
 for(const cohort of [null,0,-1,1.2,NaN])assert.equal(await conversionCohortReady(db('masa-banishima'),8,cohort),false)
 assert.equal(await conversionCohortReady(db('masa-banishima'),8,7),false)
 assert.equal(await conversionCohortReady(db('masa-banishima',[{...ready,checkedAt:now}]),8,7,true),true)
 assert.deepEqual(calls.at(-1).args,[8,7,'masa-banishima'])
 assert.ok(calls.some(call=>call.sql==='SELECT pg_advisory_xact_lock(2026123015,$1)'&&call.args[0]===8))
})
test('readiness never extends #101 default-deny delivery or enables conversion',async()=>{
 const config=readEmailPolicy({EMAIL_ALLOWED_TYPES:'enrollment-confirmation',EMAIL_ENROLLMENT_CUTOFF:now.toISOString()})
 for(const type of ['welcome','day-1','closing-survey','waitlist-conversion','enrollment-confirmation'])
  assert.equal(isEmailDeliveryAllowed(config,{type,courseSlug:'masa-banishima',templateKey:type,enrollmentCreatedAt:now}),false)
 assert.equal(isEmailDeliveryAllowed(config,{type:'enrollment-confirmation',courseSlug:'chronic-dehydration',templateKey:'enrollment-confirmation',enrollmentCreatedAt:now}),true)
 let reads=0,sends=0
 const old={...process.env}
 try{
  Object.assign(process.env,{EMAIL_ALLOWED_TYPES:'enrollment-confirmation',EMAIL_ENROLLMENT_CUTOFF:now.toISOString(),WAITLIST_CONVERSION_ENABLED:'true'})
  assert.deepEqual(await dispatchBatch({query:async()=>{reads++;throw Error('must not read')}},8,1,1,{noNetwork:true,dryRun:false,send:async()=>{sends++}}),{disabled:true,sent:0})
  assert.equal(reads,0);assert.equal(sends,0)
 }finally{for(const key of Object.keys(process.env))if(!(key in old))delete process.env[key];Object.assign(process.env,old)}
})
test('waitlist intake stays open with the authorized confirmation sending enabled',()=>{
 const env={APP_ENV:'local',WAITLIST_ENABLED:'true',EMAIL_SENDING_ENABLED:'true',EMAIL_TEST_SEND_ENABLED:'false',
  EMAIL_ALLOWED_TYPES:'enrollment-confirmation',EMAIL_ENROLLMENT_CUTOFF:now.toISOString(),WAITLIST_CONVERSION_ENABLED:'false',
  WAITLIST_RATE_SECRET:'synthetic-waitlist-rate-secret-32-characters',WAITLIST_ORIGIN:'http://127.0.0.1:8126',WAITLIST_EXCLUDED_EMAILS:'excluded@example.invalid'}
 assert.equal(activationReady(env),true)
 assert.equal(activationReady({...env,EMAIL_ALLOWED_TYPES:'welcome'}),false)
})

test('simulator provenance recorded after claim blocks the final provider boundary',async()=>{
 const {workEmails}=await import('../emails/worker.ts')
 let simulationRecorded=false,sends=0
 const queries=[]
 const template={id:1,course_id:4,key:'enrollment-confirmation',course_slug:'chronic-dehydration',trigger:'enrollment',send_at:null,send_until:null,not_before:null}
 const claim={id:10,course_id:4,attempts:1,idempotency_key:'synthetic',email:'synthetic@example.invalid',name:'Synthetic',allowed:true,deadline:null,course_slug:'chronic-dehydration',template_key:'enrollment-confirmation',enrollment_created_at:now}
 const db={release(){},async query(sql){queries.push(sql)
  if(sql.includes('pg_try_advisory_xact_lock'))return {rows:[{locked:true}]}
  if(sql.includes('SELECT dedupe_until FROM email_sends'))return {rows:[{dedupe_until:null}]}
  if(sql.includes('WITH k AS')){assert.match(sql,/payment_simulation_checkouts/);return {rows:[claim]}}
  if(sql.includes('FROM course_emails t JOIN courses c'))return {rows:[template]}
  if(sql.includes('FROM enrollments e JOIN users u')){assert.match(sql,/payment_simulation_checkouts/);return {rows:[{user_id:2,created_at:now,send_id:null}]}}
  if(sql.startsWith('SELECT 1 WHERE NOT EXISTS'))return {rows:simulationRecorded?[]:[{}]}
  return {rows:[],rowCount:1}
 }}
 const config={enabled:true,provider:'log',allowlist:null,allowedTypes:['enrollment-confirmation'],enrollmentCutoff:now,serverURL:'https://example.invalid',linkSecret:'synthetic-link-secret-at-least-32-characters'}
 const summary=await workEmails({query:db.query,connect:async()=>db},config,{dryRun:false,send:async()=>{sends++;return {ok:true,messageId:null}}},now,()=>now,{afterClaim:async()=>{simulationRecorded=true}})
 assert.equal(sends,0);assert.equal(summary.templates['4:enrollment-confirmation'].skipped,1)
 assert.ok(queries.some(sql=>sql.includes("last_error='simulation_enrollment'")))
})

test('conversion simulator exclusion keeps retained entry and checkout identity alongside current identity',async()=>{
 const {noSimulationRecipientSql}=await import('../emails/simulation-exclusion.ts')
 const sql=noSimulationRecipientSql()
 assert.match(sql,/sim\.entry_id=e\.id/)
 assert.match(sql,/normalize_email_address\(si\.login_email\)=normalize_email_address\(e\.email_normalized\)/)
 assert.match(sql,/normalize_email_address\(su\.email\)=normalize_email_address\(e\.email_normalized\)/)
})
