import assert from 'node:assert/strict'
import {getPayload, type PayloadRequest} from 'payload'
import config from '../payload.config.ts'
import {assertReconciliationFixtureEnvironment} from './reconciliation-fixture-environment.mjs'
import {backfill,cutover,parity} from '../surveys/phase2.mjs'
import {readSurveyReport} from '../surveys/postgres.ts'
import {surveyStagingCloseRollback} from '../surveys/verification-endpoints.ts'
import {Pool as PostgresPool} from 'pg'
import {closeStagingSurveyRollback} from '../staging/survey-close-rollback.ts'
import {stagingIdentity} from '../staging/survey-operations.mjs'

assertReconciliationFixtureEnvironment()
const payload = await getPayload({config}), pool = payload.db.pool
const saved = {...process.env}, serverURL = payload.config.serverURL
try {
  const admin = await payload.create({collection:'users',data:{email:'close-admin@example.test',password:'Disposable fixture 123!',name:'Fixture',role:'admin',disabled:false,testUser:true}})
  const learner = await payload.create({collection:'users',data:{email:'close-learner@example.test',password:'Disposable fixture 123!',name:'Fixture learner',role:'learner',disabled:false,testUser:false}})
  const old = [{kind:'scale',label:'First',low:'Low',high:'High',key:'first'}, {kind:'scale',label:'Last',low:'Low',high:'High',questionId:'last'}]
  const current = [old[0],{kind:'scale',label:'Inserted',low:'Low',high:'High',key:'inserted'},old[1]]
  const course = await payload.create({collection:'courses',data:{slug:'close-rollback-fixture',title:'Fixture',format:'document',state:'draft',surveyEnabled:true,surveyClosingEnabled:true,surveyQuestions:old}})
  await pool.query(`INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview,legacy_course_stage)
    VALUES($1,$2,'before',$3,'[2,5]',false,true),($1,$2,'after',$3,'[3,4]',false,true)`,[learner.id,course.id,JSON.stringify(old)])
  await backfill(pool)
  await cutover(pool,{oldWritersRetired:true})
  const before = await readSurveyReport(pool,course.id)
  assert.deepEqual(before!.rows.find(r=>r.email===learner.email)?.before,[2,5])
  assert.deepEqual(before!.rows.find(r=>r.email===learner.email)?.after,[3,4])
  const originals = (await pool.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows
  const assignments = (await pool.query('SELECT * FROM survey_assignments WHERE course_id=$1 ORDER BY stage',[course.id])).rows
  const revision = (await pool.query("SELECT cms_survey_revision($1,$2::jsonb,'{}'::jsonb,'fixture') AS id",[assignments[0].survey_id,JSON.stringify(current)])).rows[0].id
  await assert.rejects(pool.query('UPDATE survey_assignments SET revision_id=$1 WHERE id=$2',[revision,assignments[0].id]),/rollback/)
  payload.config.serverURL='https://staging.example.test'
  const request = (user: unknown = admin) => Object.assign(new Request('https://staging.example.test/admin/api/survey-staging-close-rollback',{method:'POST',headers:{origin:payload.config.serverURL}}),{user:{...user as object,collection:'users'},payload}) as PayloadRequest
  const fingerprint = async () => (await pool.query(`SELECT (SELECT to_jsonb(s) FROM survey_migration_state s WHERE id=1) AS state,
    (SELECT jsonb_agg(a ORDER BY id) FROM survey_migration_audit a) AS audit`)).rows
  const initial = await fingerprint()
  assert.equal((await surveyStagingCloseRollback(request())).status,403)
  assert.deepEqual(await fingerprint(),initial,'Outside Staging writes nothing')
  Object.assign(process.env,{APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:stagingIdentity.service,RENDER_EXTERNAL_HOSTNAME:stagingIdentity.hostname,
    DATABASE_URL:`postgres://fixture:fixture@${stagingIdentity.databaseHost}/${stagingIdentity.database}`,EMAIL_SENDING_ENABLED:'false'})
  delete process.env.CMS_SURVEY_OPERATIONS_HOLD_ID
  const wrongDatabase = new PostgresPool({connectionString:'postgres://cms_phase2@127.0.0.1:55473/postgres'})
  try {
    await assert.rejects(closeStagingSurveyRollback(wrongDatabase,admin.id),/database identity mismatch/)
    assert.deepEqual(await fingerprint(),initial,'Actual database identity is checked independently of deployment URL')
  } finally {await wrongDatabase.end()}
  delete process.env.CMS_SURVEY_OPERATIONS_HOLD_ID
  assert.equal((await surveyStagingCloseRollback(request(learner))).status,403)
  assert.deepEqual(await fingerprint(),initial)
  await pool.query('UPDATE users SET disabled=true WHERE id=$1',[admin.id])
  assert.equal((await surveyStagingCloseRollback(request())).status,503)
  assert.deepEqual(await fingerprint(),initial,'DB-disabled admin writes nothing')
  await pool.query('UPDATE users SET disabled=false WHERE id=$1',[admin.id])
  // Late audit failure must roll back the flag as well.
  await pool.query(`CREATE FUNCTION close_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.operation='staging-close-rollback' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER close_fixture_fail BEFORE INSERT ON survey_migration_audit FOR EACH ROW EXECUTE FUNCTION close_fixture_fail()`)
  assert.equal((await surveyStagingCloseRollback(request())).status,503)
  assert.deepEqual(await fingerprint(),initial)
  await pool.query('DROP TRIGGER close_fixture_fail ON survey_migration_audit; DROP FUNCTION close_fixture_fail()')
  const results = await Promise.all([surveyStagingCloseRollback(request()),surveyStagingCloseRollback(request())])
  assert.deepEqual(results.map(r=>r.status),[200,200])
  assert.deepEqual((await Promise.all(results.map(r=>r.json()))).map(r=>r.changed).sort(),[false,true])
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM survey_migration_audit WHERE operation='staging-close-rollback'")).rows[0].n,1)
  const closed = await fingerprint()
  assert.equal((await surveyStagingCloseRollback(request())).status,200)
  assert.deepEqual(await fingerprint(),closed)
  await pool.query('UPDATE survey_assignments SET revision_id=$1 WHERE id=$2',[revision,assignments[0].id])
  const report = await readSurveyReport(pool,course.id)
  const row = report!.rows.find(r=>r.email===learner.email)!
  assert.deepEqual(assignments[0].stage==='before'?row.before:row.after,assignments[0].stage==='before'?[2,null,5]:[3,null,4])
  assert.deepEqual(assignments[0].stage==='before'?row.after:row.before,assignments[0].stage==='before'?[3,4]:[2,5])
  assert.deepEqual((await pool.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows,originals,'Stored response rows stay byte-for-byte unchanged')
  const proof = await parity(pool)
  assert.equal(proof.changed,0); assert.equal(proof.unmatched,0)
  console.log('PASS staging rollback closure: authorization, atomic failure, concurrent idempotence, legacy rebind, snapshot report and immutable responses')
} finally {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env,saved)
  payload.config.serverURL=serverURL
  await payload.destroy()
}
