import assert from 'node:assert/strict'
import test from 'node:test'
import {generateKeyPair, exportSPKI, CompactSign} from 'jose'
import {reconcileStagingSurveys, surveyReconciliationAllowed} from '../staging/survey-reconciliation.ts'
import {surveyStagingReconcile} from '../surveys/verification-endpoints.ts'
import {verifyOperationsManifest, stagingIdentity, requireFreshManifest, surveyMaintenanceHeld} from '../staging/survey-operations.mjs'
import {collectPages,checkProviderEvidence,readProviderJson,collectProviderEvidence} from '../staging/collect-survey-operations.mjs'

const admin={id:5,collection:'users',role:'admin',disabled:false}
const allowed={APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:stagingIdentity.service,
  RENDER_EXTERNAL_HOSTNAME:stagingIdentity.hostname,
  DATABASE_URL:`postgres://fixture:fixture@${stagingIdentity.databaseHost}/${stagingIdentity.database}`,
  EMAIL_SENDING_ENABLED:'false',CMS_SURVEY_QA_FIXTURE_ENABLED:'true',CMS_SURVEY_QA_LEARNER_ID:'6',
  CMS_SURVEY_QA_RECONCILE_ENABLED:'true',RENDER_GIT_COMMIT:'a'.repeat(40),CMS_SURVEY_OPERATIONS_HOLD_ID:'fixture-hold-123456'}
const {publicKey,privateKey}=await generateKeyPair('EdDSA',{crv:'Ed25519'})
allowed.CMS_SURVEY_OPERATIONS_PUBLIC_KEY=await exportSPKI(publicKey)
const now=Date.now()
const manifest={version:1,purpose:'survey-staging-initial-cutover',environment:'staging',...stagingIdentity,
  deploy:'dep-fixture',commit:'a'.repeat(40),expectedEpoch:0,operationId:'fixture-operation-123456',holdId:'fixture-hold-123456',
  operatorRecord:'Trusted operator inventory with all jobs and CLI writers drained and retired under exclusive hold.',
  evidenceHash:'b'.repeat(64),observedStart:now,observedEnd:now,issuedAt:now,expiresAt:now+120000}
const sign=async(m=manifest,key=privateKey)=>({manifest:await new CompactSign(Buffer.from(JSON.stringify(m))).setProtectedHeader({alg:'EdDSA',typ:'cms-survey-cutover+jws'}).sign(key)})
const request=({user=admin,origin='https://staging.example.test',method='POST',query='',body='{}'}={})=>{
 const req=Object.assign(new Request('https://staging.example.test/admin/api/survey-staging-reconcile'+query,
  {method,headers:{origin,'content-type':'application/json'},...(method==='POST'?{body}:{})}),
 {user,payload:{config:{serverURL:'https://staging.example.test'}}})
 Object.defineProperty(req.payload,'db',{get(){assert.fail('DB accessor')}})
 return req
}
async function environment(overrides,work){
 const saved={...process.env};try{Object.assign(process.env,allowed,overrides);await work()}
 finally{for(const key of Object.keys({...allowed,...overrides}))if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key]}
}
test('production forbidden before DB accessor; admin origin method query and bounded body checks',async()=>{
 await environment({APP_ENV:'production'},async()=>assert.equal((await surveyStagingReconcile(request())).status,403))
 await environment({},async()=>{
  for(const user of [null,{...admin,role:'learner'},{...admin,disabled:true},{...admin,collection:'other'}])assert.equal((await surveyStagingReconcile(request({user}))).status,403)
  assert.equal((await surveyStagingReconcile(request({origin:'https://evil.example.test'}))).status,403)
  for(const opts of [{query:'?x=1'},{body:'x'.repeat(12001)},{body:'{}'},{method:'GET'}])assert.equal((await surveyStagingReconcile(request(opts))).status,400)
 })
})
test('fixed Ed25519 signature, strict schema and exact identity binding',async()=>{
 assert.deepEqual(await verifyOperationsManifest(await sign(),allowed),manifest)
 for(const field of ['purpose','environment','service','hostname','databaseId','databaseHost','database','deploy','commit','holdId','expectedEpoch','version','evidenceHash']){
  await assert.rejects(verifyOperationsManifest(await sign({...manifest,[field]:'wrong'}),allowed),undefined,field)
 }
 await assert.rejects(verifyOperationsManifest(await sign({...manifest,extra:true}),allowed))
 const wrong=await generateKeyPair('EdDSA',{crv:'Ed25519'})
 await assert.rejects(verifyOperationsManifest(await sign(manifest,wrong.privateKey),allowed))
})
test('expiry and observation window enforced again after lock waits; maintenance staging only',()=>{
 for(const m of [{...manifest,expiresAt:now-1},{...manifest,issuedAt:now+6000},{...manifest,observedStart:now-120001},{...manifest,expiresAt:now+120001}])assert.throws(()=>requireFreshManifest(m,now))
 assert.throws(()=>requireFreshManifest(manifest,now+120001))
 assert.equal(surveyMaintenanceHeld(allowed),true);assert.equal(surveyMaintenanceHeld({...allowed,APP_ENV:'production'}),false)
})
test('collector follows short pages to exhaustion and rejects malformed/repeated cursors and API errors',async()=>{
 const calls=[]
 const rows=await collectPages(async path=>{calls.push(path);return calls.length===1?[{service:{id:'s'},cursor:'next'}]:[]},'/services','service')
 assert.deepEqual(rows,[{id:'s'}]);assert.match(calls[1],/cursor=next/)
 await assert.rejects(collectPages(async()=>[{service:{id:'s'}}],'/services','service'))
 await assert.rejects(collectPages(async()=>[{service:{id:'s'},cursor:'same'}],'/services','service'))
 await assert.rejects(collectPages(async()=>{throw Error('API')},'/services','service'))
})
test('collector rejects transition deployments, extra instances, external access, jobs and incomplete operator inventory',()=>{
 const service={id:stagingIdentity.service,type:'web_service',branch:'develop',autoDeploy:'no',suspended:'not_suspended',serviceDetails:{numInstances:1,plan:'free',url:`https://${stagingIdentity.hostname}`}}
 const deploys=[{id:'dep-fixture',status:'live',commit:{id:manifest.commit}}]
 const db={id:stagingIdentity.databaseId,databaseName:stagingIdentity.database,ipAllowList:[],status:'available'}
 const services=[{id:service.id},{id:'other-worker'}]
 const record={holdId:manifest.holdId,reviewedServices:services.map(s=>s.id),statement:manifest.operatorRecord}
 assert.equal(checkProviderEvidence(service,deploys,db,services,[],manifest.commit,record).id,'dep-fixture')
 for(const args of [
  [service,[...deploys,{status:'build_in_progress'}],db,services,[],manifest.commit,record],
  [{...service,serviceDetails:{...service.serviceDetails,numInstances:2}},deploys,db,services,[],manifest.commit,record],
  [service,deploys,{...db,ipAllowList:[{}]},services,[],manifest.commit,record],
  [service,deploys,db,services,[{status:'running'}],manifest.commit,record],
  [service,deploys,db,services,[],manifest.commit,{...record,reviewedServices:[service.id]}],
 ]) assert.throws(()=>checkProviderEvidence(...args))
})

test('database URL overrides, exact staging flags and external hosts refuse',()=>{
 assert.equal(surveyReconciliationAllowed(allowed),true)
 for(const field of ['APP_ENV','RENDER','RENDER_SERVICE_ID','RENDER_EXTERNAL_HOSTNAME','EMAIL_SENDING_ENABLED','CMS_SURVEY_QA_RECONCILE_ENABLED'])assert.equal(surveyReconciliationAllowed({...allowed,[field]:undefined}),false,field)
 for(const url of [allowed.DATABASE_URL+'?host=external.invalid',allowed.DATABASE_URL+'?options=-crole=owner',allowed.DATABASE_URL.replace(stagingIdentity.databaseHost,'external.invalid'),allowed.DATABASE_URL.replace(stagingIdentity.database,'other'),allowed.DATABASE_URL.replace('-a/','-a:5433/')])assert.equal(surveyReconciliationAllowed({...allowed,DATABASE_URL:url}),false)
})


test('collector uses the exact staging database resource and jq removes private provider fields',async()=>{
 const paths=[]
 const result=await collectProviderEvidence(async path=>{
  paths.push(path)
  if(path.includes('/postgres/')) return {id:'dpg-dcnam6lckfvc73db38e0-a'}
  if(path.includes('?')) return []
  return {id:stagingIdentity.service}
 })
 assert(paths.includes('/postgres/dpg-dcnam6lckfvc73db38e0-a'))
 assert.equal(result.database.id,'dpg-dcnam6lckfvc73db38e0-a')
 let calls=0
 const projected=await readProviderJson('/services/'+stagingIdentity.service+'/deploys?limit=100','fixture-key',async(url,options)=>{
  calls++;assert.equal(options.method,'GET');assert.match(url,/^https:\/\/api[.]render[.]com\/v1\/services\//)
  return {ok:true,text:async()=>JSON.stringify([{cursor:'next',deploy:{id:'dep-fixture',status:'live',commit:{id:'a'.repeat(40),message:'private',author:'private'}}}])}
 })
 assert.equal(calls,1)
 assert.deepEqual(projected,[{cursor:'next',deploy:{id:'dep-fixture',status:'live',commit:{id:'a'.repeat(40)},finishedAt:null}}])
 await assert.rejects(readProviderJson('/services','fixture-key',async()=>({ok:true,text:async()=>'{bad'})))
 await assert.rejects(readProviderJson('/services','fixture-key',async()=>({ok:false})))
 await assert.rejects(readProviderJson('/postgres/unapproved','fixture-key',async()=>assert.fail('Unapproved network call')))
})

test('retirement accepts realistic terminal deployment history but rejects transitional and unknown states',()=>{
 const service={id:stagingIdentity.service,type:'web_service',branch:'develop',autoDeploy:'no',suspended:'not_suspended',serviceDetails:{numInstances:1,plan:'free',url:`https://${stagingIdentity.hostname}`}}
 const live={id:'dep-fixture',status:'live',commit:{id:manifest.commit}}
 const db={id:'dpg-dcnam6lckfvc73db38e0-a',databaseName:stagingIdentity.database,ipAllowList:[],status:'available'}
 const services=[{id:service.id}]
 const record={holdId:manifest.holdId,reviewedServices:[service.id],statement:manifest.operatorRecord}
 const history=['deactivated','canceled','build_failed','update_failed'].map(status=>({id:'dep-history-'+status,status}))
 assert.equal(checkProviderEvidence(service,[live,...history],db,services,[],manifest.commit,record),live)
 for(const status of ['build_in_progress','update_in_progress','pre_deploy_in_progress','mystery']) {
  assert.throws(()=>checkProviderEvidence(service,[live,...history,{status}],db,services,[],manifest.commit,record))
 }
 assert.throws(()=>checkProviderEvidence(service,[live,{...live,id:'dep-other'}],db,services,[],manifest.commit,record))
 assert.throws(()=>checkProviderEvidence(service,[live],{...db,id:'dpg-dc3hje8u01pc73em9lh0'},services,[],manifest.commit,record))
})

test('fixture learner preflight keeps production/protected gates ahead of DB and preserves the reserved-domain query', async () => {
 const {requireSurveyFixtureLearner,SurveyFixtureLearnerError}=await import('../staging/survey-fixture.ts')
 const db={query:async(sql,values)=>{
  assert.match(sql,/role='learner' AND test_user AND NOT disabled/)
  assert.match(sql,/email ~ '\^\[\^@\]\+@example\[\.\]\(test\|invalid\)\$' FOR SHARE/)
  assert.deepEqual(values,[6]);return {rowCount:1}
 }}
 assert.equal(await requireSurveyFixtureLearner(db,allowed),6)
 for(const change of [{APP_ENV:'production'},{CMS_SURVEY_QA_LEARNER_ID:'4'}]){
  await assert.rejects(requireSurveyFixtureLearner({query(){assert.fail('Forbidden DB access')}},{...allowed,...change}),/disabled/)
 }
 await assert.rejects(requireSurveyFixtureLearner({query:async()=>({rowCount:0})},allowed),SurveyFixtureLearnerError)
})

test('reconciliation admin revalidation rolls back and keeps DB failures generic', async () => {
 await environment({},async()=>{
  for(const unavailable of [true,false]){
   const queries=[]
   const client={query:async(sql)=>{
    queries.push(sql)
    if(sql.includes('current_database()'))return {rows:[{database:stagingIdentity.database}]}
    if(sql.includes("role='admin'")){ if(!unavailable)throw Error('Private database diagnostic'); return {rowCount:0} }
    return {rows:[],rowCount:0}
   },release(){}}
   const req=request({body:JSON.stringify(await sign())})
   req.payload={config:{serverURL:'https://staging.example.test'},db:{pool:{connect:async()=>client}}}
   const response=await surveyStagingReconcile(req)
   assert.equal(response.status,503)
   assert.equal(response.headers.get('cache-control'),'private, no-store')
   assert.deepEqual(await response.json(),{error:'Staging reconciliation unavailable'})
   assert.ok(!queries.some(sql=>/LOCK TABLE|cms_survey_sync_course|INSERT|UPDATE|ALTER|DROP|CREATE/.test(sql)))
   assert.equal(queries.at(-1),'ROLLBACK')
  }
 })
})

test('legacy fixture refuses connection overrides before importing Payload or accessing a database', async () => {
 const {assertReconciliationFixtureEnvironment}=await import('./reconciliation-fixture-environment.mjs')
 const {spawnSync}=await import('node:child_process')
 const fixture={DATABASE_URL:'postgres://cms_phase2@127.0.0.1:55473/course_hub_private_preview_db_20261225',
  TMPDIR:'/tmp/cms-phase2-proof/job',EMAIL_SENDING_ENABLED:'false'}
 assert.equal(assertReconciliationFixtureEnvironment(fixture).hostname,'127.0.0.1')
 for(const query of ['host=remote.example.invalid','port=5432','database=unowned','options=-crole=owner']){
  const env={...process.env,...fixture,DATABASE_URL:fixture.DATABASE_URL+'?'+query,PAYLOAD_SECRET:''}
  assert.throws(()=>assertReconciliationFixtureEnvironment(env),/Owned disposable reconciliation proof only/)
  const result=spawnSync(process.execPath,['--import','tsx','tests/cms-survey-reconciliation.integration.ts'],
   {env,encoding:'utf8',timeout:15000})
  assert.equal(result.status,1)
  assert.match(result.stderr,/Owned disposable reconciliation proof only/)
  assert.doesNotMatch(result.stderr,/PAYLOAD_SECRET must|ECONNREFUSED|ENOTFOUND/)
 }
})


test('replacement DB is accepted without fixture flags; retired/prod identities fail closed', async () => {
 const env={...allowed};delete env.CMS_SURVEY_QA_FIXTURE_ENABLED;delete env.CMS_SURVEY_QA_LEARNER_ID
 assert.equal(surveyReconciliationAllowed(env),true)
 for(const change of [{RENDER_SERVICE_ID:'tdspace'},{APP_ENV:'production'},
   {DATABASE_URL:'postgres://fixture:fixture@dpg-dc3hje8u01pc73em9lh0-a/course_hub_private_preview_db'},
   {EMAIL_SENDING_ENABLED:'true'}]) {
  assert.equal(surveyReconciliationAllowed({...env,...change}),false)
  await assert.rejects(reconcileStagingSurveys({connect(){assert.fail('Forbidden DB access')}},5,{...env,...change}),/disabled/)
 }
 await assert.rejects(reconcileStagingSurveys({connect(){assert.fail('Invalid manifest DB access')}},5,env,{}),/Invalid manifest/)
})

test('reconciliation cannot seed synthetic courses or change enrollments', async () => {
 const {readFile}=await import('node:fs/promises')
 const source=await readFile(new URL('../staging/survey-reconciliation.ts',import.meta.url),'utf8')
 assert.doesNotMatch(source,/survey-fixture|seedSurveyFixture|requireSurveyFixtureLearner|CMS_SURVEY_QA_FIXTURE_ENABLED/)
 assert.doesNotMatch(source,/(INSERT INTO|UPDATE|DELETE FROM)\s+(courses|lessons|enrollments)\b/i)
 assert.match(source,/backfillInTransaction/)
 assert.match(source,/return \{parity:proof\}/)
})
