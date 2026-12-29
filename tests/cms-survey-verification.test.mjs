import assert from 'node:assert/strict'
import test from 'node:test'
import {surveyParityVerification, surveyStagingFixture} from '../surveys/verification-endpoints.ts'
import {surveyFixtureAllowed, seedSurveyFixture} from '../staging/survey-fixture.ts'

const admin = {id:5, collection:'users', role:'admin', disabled:false}
const allowed = {APP_ENV:'staging', RENDER:'true', RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',
  RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com', DATABASE_URL:'postgres://fixture:fixture@dpg-dcnam6lckfvc73db38e0-a/course_hub_private_preview_db_20261225',
  EMAIL_SENDING_ENABLED:'false', CMS_SURVEY_QA_FIXTURE_ENABLED:'true', CMS_SURVEY_QA_LEARNER_ID:'6'}
function request(user, {query='', method='GET', body, pool, origin} = {}) {
  const req = new Request('https://staging.example.test/admin/api/survey-parity-verify'+query,
    {method, ...(body ? {body} : {}), ...(origin ? {headers:{origin}} : {})})
  return Object.assign(req, {user, payload:{config:{serverURL:'https://staging.example.test'}, db:{pool:pool ?? {
    query(){throw Error('Database must not be accessed')}, connect(){throw Error('Database must not be accessed')},
  }}}})
}

test('parity endpoint rejects anonymous, learners, disabled admins and foreign identities before database access', async () => {
  for (const user of [null, {...admin,role:'learner'}, {...admin,disabled:true}, {...admin,collection:'other'}, {...admin,id:NaN}]) {
    const response = await surveyParityVerification(request(user, {query:'?userId=5&role=admin'}))
    assert.equal(response.status,403)
    assert.equal(response.headers.get('cache-control'),'private, no-store')
    assert.match(response.headers.get('vary'), /Authorization/)
    assert.deepEqual(await response.json(),{error:'Forbidden'})
  }
})
test('parity takes no caller-controlled IDs, SQL, manifest or write options', async () => {
  for (const query of ['?userId=5','?assignment=1','?sql=UPDATE','?manifest=true','?write=true']) {
    assert.equal((await surveyParityVerification(request(admin,{query}))).status,400)
  }
  assert.equal((await surveyParityVerification(request(admin,{method:'POST',body:'{}'}))).status,400)
})
test('parity revalidates current admin role and disablement in the database', async () => {
  const calls=[]
  const response=await surveyParityVerification(request(admin,{pool:{query:async (sql,values)=>{
    calls.push({sql,values});return {rows:[],rowCount:0}
  },connect(){throw Error('Verifier must not run')}}}))
  assert.equal(response.status,403)
  assert.equal(calls.length,1)
  assert.match(calls[0].sql,/role='admin' AND NOT disabled/)
  assert.deepEqual(calls[0].values,[5])
})
test('parity sanitizes authentication and verification database errors', async () => {
  for (const authFailure of [true,false]) {
    const pool={query:async ()=>{if(authFailure)throw Error('postgres://secret@private/db SQL row email');return {rowCount:1}},
      connect:async ()=>{throw Error('postgres://secret@private/db SQL row email')}}
    const response=await surveyParityVerification(request(admin,{pool}))
    assert.equal(response.status,503)
    assert.deepEqual(await response.json(),{error:'Parity verification unavailable'})
    assert.equal(response.headers.get('cache-control'),'private, no-store')
  }
})
test('fixture gate fails closed for every staging requirement, including real or missing learner IDs', async () => {
  assert.equal(surveyFixtureAllowed(allowed),true)
  for (const name of Object.keys(allowed)) assert.equal(surveyFixtureAllowed({...allowed,[name]:undefined}),false,name)
  for (const change of [{APP_ENV:'production'},{APP_ENV:'local'},{RENDER_SERVICE_ID:'production'},
    {DATABASE_URL:'postgres://fixture:fixture@external.invalid/fixture'}, {EMAIL_SENDING_ENABLED:'true'},
    {CMS_SURVEY_QA_LEARNER_ID:'4'},{CMS_SURVEY_QA_LEARNER_ID:'1.2'},{CMS_SURVEY_QA_LEARNER_ID:'2147483648'}]) {
    assert.equal(surveyFixtureAllowed({...allowed,...change}),false)
  }
  // Render staging normally has NODE_ENV=production; this is not APP_ENV.
  assert.equal(surveyFixtureAllowed({...allowed,NODE_ENV:'production'}),true)
})
test('fixture service refuses production before opening a database connection', async () => {
  await assert.rejects(seedSurveyFixture({connect(){throw Error('Unexpected database access')}},5,{...allowed,APP_ENV:'production'}), /disabled/)
})
test('HTTP fixture path uses real environment gates, requires admin and same-origin, and rejects input', async () => {
  const saved={...process.env}
  try {
    Object.assign(process.env,allowed)
    for (const user of [null,{...admin,role:'learner'},{...admin,disabled:true}]) {
      assert.equal((await surveyStagingFixture(request(user,{method:'POST'}))).status,403)
    }
    for (const origin of [undefined,'https://evil.example.test','null']) {
      assert.equal((await surveyStagingFixture(request(admin,{method:'POST',origin}))).status,403)
    }
    for (const options of [{query:'?learner=4'},{body:'{}'},{method:'GET'}]) {
      assert.equal((await surveyStagingFixture(request(admin,{method:'POST',origin:'https://staging.example.test',...options}))).status,400)
    }
    process.env.APP_ENV='production'
    assert.equal((await surveyStagingFixture(request(admin,{method:'POST',origin:'https://staging.example.test'}))).status,403)
  } finally {
    for (const key of Object.keys(allowed)) {
      if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key]
    }
  }
})

test('close rollback refuses outside staging and non-admins before database access', async () => {
  const {surveyStagingCloseRollback} = await import('../surveys/verification-endpoints.ts')
  const saved = {...process.env}
  try {
    Object.assign(process.env,allowed)
    for (const user of [null,{...admin,role:'learner'},{...admin,disabled:true},{...admin,collection:'other'}]) {
      assert.equal((await surveyStagingCloseRollback(request(user,{method:'POST',origin:'https://staging.example.test'}))).status,403)
    }
    for (const change of [{APP_ENV:'production'},{APP_ENV:'local'},{RENDER_SERVICE_ID:'other'}, {EMAIL_SENDING_ENABLED:'true'}]) {
      Object.assign(process.env,allowed,change)
      assert.equal((await surveyStagingCloseRollback(request(admin,{method:'POST',origin:'https://staging.example.test'}))).status,403)
    }
    Object.assign(process.env,allowed)
    assert.equal((await surveyStagingCloseRollback(request(admin,{method:'POST',origin:'https://foreign.example.test'}))).status,403)
    process.env.CMS_SURVEY_OPERATIONS_HOLD_ID='fixture-hold'
    assert.equal((await surveyStagingCloseRollback(request(admin,{method:'POST',origin:'https://staging.example.test'}))).status,503)
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env,saved)
  }
})
