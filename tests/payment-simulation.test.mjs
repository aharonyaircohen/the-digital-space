import test from 'node:test'
import assert from 'node:assert/strict'
import {paymentSimulationEnabled} from '../simulation/config.ts'
import {simulationOffering} from '../simulation/policy.ts'
import {readGrowConfig} from '../grow/config.ts'
import {deliverGrow} from '../grow/approve.ts'
import {checkoutProviderUrl} from '../offering/provider.ts'
import {paymentScheduleClosed} from '../offering/domain.ts'
import {simulationForm} from '../simulation/http.ts'
const staging={APP_ENV:'staging',PAYMENT_SIMULATION_ENABLED:'true',EMAIL_SENDING_ENABLED:'false',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com'}
const local={APP_ENV:'local',NODE_ENV:'test',PAYMENT_SIMULATION_ENABLED:'true',EMAIL_SENDING_ENABLED:'false'}
test('simulation capability fails closed, including production with opt-in',()=>{
 for(const env of [staging,local])assert.equal(paymentSimulationEnabled(env),true)
 for(const patch of [{APP_ENV:'production'},{RENDER_SERVICE_ID:'srv-dc5t55s9v7es73btkb3g',RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com'},{SERVER_URL:'https://tdspace.onrender.com'},{NEXT_PUBLIC_SERVER_URL:'https://gameofcreation.tech'},{APP_ENV:undefined},{APP_ENV:'unknown'},{PAYMENT_SIMULATION_ENABLED:'false'},{PAYMENT_SIMULATION_ENABLED:undefined},{EMAIL_SENDING_ENABLED:'true'},{RENDER_SERVICE_ID:'other'},{RENDER_EXTERNAL_HOSTNAME:'other.onrender.com'}])assert.equal(paymentSimulationEnabled({...staging,...patch}),false,JSON.stringify(patch))
 for(const patch of [{RENDER:'true'},{PAYLOAD_RENDER_STAGING:'1'},{RENDER_SERVICE_ID:'hosted'},{NODE_ENV:'production'},{APP_ENV:undefined}])assert.equal(paymentSimulationEnabled({...local,...patch}),false)
 assert.equal(paymentSimulationEnabled({...local,NODE_ENV:'production',PAYLOAD_LOCAL_BENCHMARK:'1'}),true)
})
test('active simulation centrally blocks Grow config, cached transport, and real redirects',async()=>{
 const previous={...process.env}
 try{
 Object.assign(process.env,local)
 const config=readGrowConfig({...local,GROW_ENABLED:'true',GROW_PAGE_CODE:'present',GROW_USER_ID:'present'})
 assert.deepEqual(config,{enabled:false,approval:undefined})
 let calls=0
 const result=await deliverGrow({base:'https://secure.meshulam.co.il/api/light/server/1.0',pageCode:'present',userId:'present'},{},async()=>{calls++;throw Error('Grow request forbidden')})
 assert.equal(calls,0);assert.equal(result.code,'grow_simulation_disabled')
 assert.equal(checkoutProviderUrl('https://pay.grow.link/real','abc',true),'/payment-simulation/abc')
 assert.equal(checkoutProviderUrl('https://pay.grow.link/real','abc'),null)
 process.env.APP_ENV='production';assert.throws(()=>checkoutProviderUrl('https://pay.grow.link/real','abc',true),/disabled/)
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})
test('date exception is ephemeral, exact Masa only, never ordinary resolver data',()=>{
 const previous={...process.env};try{Object.assign(process.env,local)
 const course={id:1,slug:'masa-banishima',schedule:{paymentRequiresDates:true,datesAnnounced:false}}
 assert.equal(paymentScheduleClosed(course),true)
 assert.equal(paymentScheduleClosed(simulationOffering(course,{learnerId:1})),false)
 assert.equal(paymentScheduleClosed(simulationOffering(course)),true)
 assert.throws(()=>simulationOffering({...course,slug:'other'},{learnerId:1}),/unavailable/)
 process.env.APP_ENV='production';assert.throws(()=>simulationOffering(course,{learnerId:1}),/disabled/)
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})
test('direct HTTP mutation is blocked before DB use in production and with flag off',async()=>{
 const previous={...process.env};try{Object.assign(process.env,local)
 for(const patch of [{APP_ENV:'production'},{APP_ENV:'unknown'},{APP_ENV:''},{PAYMENT_SIMULATION_ENABLED:'false'}]){
  Object.assign(process.env,local,patch)
  await assert.rejects(()=>simulationForm(new Request('http://127.0.0.1/submit',{method:'POST'}),'simulation-start'),/disabled/)
 }
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})

test('simulator snapshot ignores public closed/waitlist and conversion flag without modifying input',async()=>{
 const {preparedSimulationOffering,simulationConsentRevision}=await import('../simulation/prerequisites.ts')
 const {resolveCourseOffering}=await import('../offering/domain.ts')
 const old={...process.env}
 try{
 Object.assign(process.env,local,{WAITLIST_CONVERSION_ENABLED:'false',WAITLIST_ENABLED:'true'})
 const course={id:8,slug:'masa-banishima',waitlistPolicy:{mode:'waitlist'},commerce:{reconciled:false,priceMinor:52000},landing:{consentRevision:null},schedule:{paymentRequiresDates:true}}
 const before=JSON.stringify(course),projected=preparedSimulationOffering(course)
 assert.equal(projected.commerce.priceMinor,36000)
 assert.equal(projected.landing.consentRevision,simulationConsentRevision)
 assert.equal(resolveCourseOffering(projected,new Date(),{correlationReady:true}).checkoutReady,true)
 assert.equal(JSON.stringify(course),before)
 for(const c of [{...course,slug:'other'},{...course,archivedAt:'2026-01-01'},{...course,registrationPaused:true}])assert.throws(()=>preparedSimulationOffering(c),/unavailable/)
 }finally{for(const key of Object.keys(process.env))if(!(key in old))delete process.env[key];Object.assign(process.env,old)}
})
test('test qualification requires exact verified login seam identity',async()=>{
 const {simulationQaIdentity,derivedQaIdentity}=await import('../auth/google-qa.ts')
 const identity=derivedQaIdentity('a'.repeat(32),'login')
 assert.equal(simulationQaIdentity(identity),true)
 for(const patch of [{email_verified:false},{email:'someone@example.invalid'},{sub:'real-google-subject'},{sub:identity.sub.replace('login','course')}])assert.equal(simulationQaIdentity({...identity,...patch}),false)
 assert.equal(simulationQaIdentity(derivedQaIdentity('a'.repeat(32),'course')),false)
})

test('synthetic qualification and learner guard reject real emails, subjects, password sessions and collisions',async()=>{
 const {simulationLearner}=await import('../simulation/policy.ts')
 const {derivedQaIdentity}=await import('../auth/google-qa.ts')
 const {qualifySimulationLearner}=await import('../auth/google-store.ts')
 const identity=derivedQaIdentity('b'.repeat(32),'login')
 const env={...staging,QA_GOOGLE_MOCK_ENABLED:'true',EMAIL_TRANSPORT:'capture',EMAIL_CAPTURE_DIR:'/tmp/test-capture'}
 let queries=0
 const connection={query:async(sql,values)=>{queries++;assert.match(sql,/id<>4/);assert.match(sql,/google_subject=\$2 AND email=\$3/);assert.deepEqual(values,[17,identity.sub,identity.email]);return {rowCount:1,rows:[]}}}
 await qualifySimulationLearner(connection,17,identity,env);assert.equal(queries,1)
 for(const e of [{...env,APP_ENV:'production'},{...env,RENDER_SERVICE_ID:'srv-dc5t55s9v7es73btkb3g'},{...env,PAYMENT_SIMULATION_ENABLED:'false'},{...env,QA_GOOGLE_MOCK_ENABLED:'false'}])await qualifySimulationLearner(connection,17,identity,e)
 await qualifySimulationLearner(connection,17,{...identity,email_verified:false},env)
 assert.equal(queries,1)
 await assert.rejects(()=>qualifySimulationLearner({query:async()=>({rowCount:0,rows:[]})},4,identity,env),/identity_mismatch/)
 const old={...process.env}
 try{
 Object.assign(process.env,staging,{SERVER_URL:'https://course-hub-private-preview.onrender.com',NEXT_PUBLIC_SERVER_URL:'https://course-hub-private-preview.onrender.com'})
 const user={id:17,role:'learner',_strategy:'google-learner-session'}
 const db=row=>({query:async()=>({rows:[row]})})
 assert.equal((await simulationLearner(db({id:17,email:identity.email,google_subject:identity.sub}),user)).id,17)
 for(const row of [{id:17,email:'real@example.com',google_subject:identity.sub},{id:17,email:identity.email,google_subject:'real-google-subject'}])await assert.rejects(()=>simulationLearner(db(row),user),/test_learner/)
 await assert.rejects(()=>simulationLearner(db({}),{...user,_strategy:'local-jwt'}),/test_learner/)
 }finally{for(const key of Object.keys(process.env))if(!(key in old))delete process.env[key];Object.assign(process.env,old)}
})
test('empty-enrollment permission handling crosses module copies but preserves infrastructure errors',async()=>{
 const {isPayloadForbidden}=await import('../auth/payload-forbidden.ts')
 assert.equal(isPayloadForbidden(Object.assign(new Error('permission'),{name:'Forbidden',status:403,isPublic:true,isOperational:true,data:null})),true)
 for(const error of [new Error('database unavailable'),Object.assign(new Error('generic denial'),{status:403}),{name:'Forbidden',status:403,isPublic:true,isOperational:true,data:null}])assert.equal(isPayloadForbidden(error),false)
})
test('external integrations cannot claim or retry the simulator provider namespace',async()=>{
 const {enrollmentInput,processInbox}=await import('../integrations/intake.ts')
 assert.throws(()=>enrollmentInput({provider:'payment_simulation',externalEventId:'forged',email:'qa@example.invalid',name:'QA',courseId:8}),/invalid_payload/)
 let calls=0
 const db={query:async sql=>{calls++;return {rows:sql.startsWith('SELECT id,provider')?[{id:1,provider:'payment_simulation',payload:{}}]:[]}},release(){}}
 assert.equal(await processInbox({connect:async()=>db},1),'unchanged');assert.equal(calls,3)
})
test('hosted runner refuses production, missing markers and arbitrary origin before effects',async()=>{
 const {createRequire}=await import('node:module'),require=createRequire(import.meta.url)
 const runner=require('../ops/qa/payment-simulation.cjs')
 const env={...staging,TASK119_HOSTED:'true',QA_GOOGLE_MOCK_ENABLED:'true',EMAIL_TRANSPORT:'capture',EMAIL_CAPTURE_DIR:'/tmp/unused',WAITLIST_ENABLED:'true',WAITLIST_CONVERSION_ENABLED:'false',QA_VERIFIED_STAGING_DB_HOST:'staging.invalid',QA_PRODUCTION_DB_HOST:'production.invalid',TASK119_SHOTS:'/tmp/shots'}
 assert.equal(runner.settings(env).hosted,true)
 for(const EMAIL_PROVIDER of [undefined,'log']){
  assert.equal(runner.settings({...env,EMAIL_PROVIDER}).hosted,true)
  assert.throws(()=>runner.settings({...env,EMAIL_PROVIDER,BREVO_API_KEY:'fixture-only'}))
 }
 for(const EMAIL_PROVIDER of ['brevo','arbitrary','','LOG','Log',' log','log ','log\n',' '])assert.throws(()=>runner.settings({...env,EMAIL_PROVIDER}))
 for(const patch of [{APP_ENV:'production'},{BASE_URL:'https://tdspace.onrender.com'},{RENDER_SERVICE_ID:'srv-dc5t55s9v7es73btkb3g'},{WAITLIST_CONVERSION_ENABLED:'true'},{DATABASE_URL:'postgres://unused'},{EMAIL_SENDING_ENABLED:'true'},{QA_PRODUCTION_DB_HOST:'staging.invalid'}])assert.throws(()=>runner.settings({...env,...patch}))
 const policy={origin:runner.settings(env).origin,runID:'c'.repeat(32),attempts:0,starts:0,finishes:0}
 for(const request of [{url:policy.origin+'/admin/api/users',method:'POST'},{url:'https://tdspace.onrender.com',method:'GET'},{url:policy.origin+'/courses/masa-banishima/waitlist/submit',method:'POST'},{url:policy.origin+'/auth/google/callback?state=forged&code=forged',method:'GET'}])assert.equal(runner.allowed(request,policy),false)
})
test('conversion setup refuses existing ordinary, converted or unsubscribed entries without mutation',async()=>{
 const {simulationEntry,simulationConsentRevision}=await import('../simulation/prerequisites.ts')
 for(const row of [{id:1,status:'waiting',request_wording_version:'ordinary-approved'},{id:1,status:'converted',request_wording_version:simulationConsentRevision},{id:1,status:'waiting',unsubscribed_at:'2026-01-01',request_wording_version:simulationConsentRevision}]){
  let calls=0
  await assert.rejects(()=>simulationEntry({query:async sql=>{calls++;assert.ok(sql.startsWith('SELECT * FROM course_waitlist_entries'));return {rows:[row]}}},8,{id:17,email:'synthetic@example.invalid'}),/entry_unavailable/)
  assert.equal(calls,1)
 }
})
