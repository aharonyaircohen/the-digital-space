import {generateKeyPair, exportSPKI, CompactSign} from 'jose'
import {stagingIdentity} from '../staging/survey-operations.mjs'
import assert from 'node:assert/strict'
import type {PayloadRequest} from 'payload'
import {assertReconciliationFixtureEnvironment} from './reconciliation-fixture-environment.mjs'
import {defaultQuestions} from '../surveys/domain.ts'
import {rollback} from '../surveys/phase2.mjs'
import {surveyStagingReconcile, surveyParityVerification} from '../surveys/verification-endpoints.ts'

assertReconciliationFixtureEnvironment()
const {getPayload} = await import('payload')
const {default:config} = await import('../payload.config.ts')
const payload = await getPayload({config}), pool = payload.db.pool
const saved = {...process.env}
const serverURL = payload.config.serverURL
payload.config.serverURL = 'http://localhost'
try {
  // Synthetic IDs deliberately outside all protected user/course identities.
  await pool.query("SELECT setval(pg_get_serial_sequence('users','id'),10)")
  await pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),20000)")
  const admin = await payload.create({collection:'users',data:{email:'reconcile-admin@example.test',
    password:'Disposable fixture password 123!',name:'Fixture',role:'admin',testUser:true,disabled:false}})
  const learner = await payload.create({collection:'users',data:{email:'reconcile-learner@example.test',
    password:'Disposable fixture password 123!',name:'Fixture',role:'learner',testUser:true,disabled:false}})
  const nonsynthetic = await payload.create({collection:'users',data:{email:'reconcile-not-marked@example.test',
    password:'Disposable fixture password 123!',name:'Fixture',role:'learner',testUser:false,disabled:false}})
  const external = await payload.create({collection:'users',data:{email:'fixture@other.invalid',
    password:'Disposable fixture password 123!',name:'Fixture',role:'learner',testUser:true,disabled:false}})
  const course = await payload.create({collection:'courses',data:{slug:'reconcile-original',title:'Fixture',
    format:'document',state:'draft',surveyEnabled:true,surveyRequired:false,surveyQuestions:defaultQuestions}})
  // This owned disposable proof models rows that predate expansion. Modern
  // INSERT triggers otherwise populate references/evidence and hide the legacy bug.
  const legacyWriter = await pool.connect()
  try {
    await legacyWriter.query('BEGIN')
    await legacyWriter.query('ALTER TABLE survey_responses DISABLE TRIGGER survey_response_guard')
    await legacyWriter.query('ALTER TABLE survey_responses DISABLE TRIGGER cms_survey_record_response')
    await legacyWriter.query(`INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview,legacy_course_stage)
      SELECT user_id,$1,'before',$2::jsonb,'[3]'::jsonb,false,true FROM unnest($3::int[]) AS user_id`,
      [course.id,JSON.stringify(defaultQuestions),[learner.id,external.id,nonsynthetic.id]])
    await legacyWriter.query('ALTER TABLE survey_responses ENABLE TRIGGER survey_response_guard')
    await legacyWriter.query('ALTER TABLE survey_responses ENABLE TRIGGER cms_survey_record_response')
    await legacyWriter.query('COMMIT')
  } catch (error) {await legacyWriter.query('ROLLBACK');throw error} finally {legacyWriter.release()}
  const originals = (await pool.query('SELECT id,cms_survey_original(to_jsonb(r)) AS original FROM survey_responses r ORDER BY id')).rows
  const fingerprint = async () => {
    const {rows:tables} = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
    const result: Record<string,unknown> = {}
    for (const {tablename} of tables) {
      const escaped = '"'+tablename.replaceAll('"','""')+'"'
      result[tablename] = (await pool.query(`SELECT md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) AS hash FROM ${escaped} t`)).rows[0].hash
    }
    return result
  }
  const actor = {id:admin.id,collection:'users',role:'admin',disabled:false}
  const post = (body?: {manifest:string}) => Object.assign(new Request('http://localhost/admin/api/survey-staging-reconcile',
    {method:'POST',headers:{origin:payload.config.serverURL!,'content-type':'application/json'},body:JSON.stringify(body ?? envelope)}),{user:actor,payload}) as unknown as PayloadRequest
  const verify = () => surveyParityVerification(Object.assign(new Request('http://localhost/admin/api/survey-parity-verify'),
    {user:actor,payload}) as unknown as PayloadRequest)
  const env = {APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',
    RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com',
    DATABASE_URL:'postgres://fixture:fixture@dpg-dcnam6lckfvc73db38e0-a/course_hub_private_preview_db_20261225',
    EMAIL_SENDING_ENABLED:'false',CMS_SURVEY_QA_FIXTURE_ENABLED:'true',CMS_SURVEY_QA_RECONCILE_ENABLED:'true',
    CMS_SURVEY_QA_LEARNER_ID:String(learner.id),CMS_SURVEY_QA_OLD_WRITERS_RETIRED:'true'}
  Object.assign(process.env,env)
  const {publicKey,privateKey} = await generateKeyPair('EdDSA',{crv:'Ed25519'})
  process.env.CMS_SURVEY_OPERATIONS_PUBLIC_KEY = await exportSPKI(publicKey)
  process.env.RENDER_GIT_COMMIT = 'a'.repeat(40)
  process.env.CMS_SURVEY_OPERATIONS_HOLD_ID = 'fixture-hold-123456'
  const now = Date.now()
  const manifest = {version:1,purpose:'survey-staging-initial-cutover',environment:'staging',...stagingIdentity,
    deploy:'dep-fixture',commit:'a'.repeat(40),expectedEpoch:0,operationId:'fixture-operation-123456',holdId:'fixture-hold-123456',
    operatorRecord:'Isolated disposable PostgreSQL; this test owns all writers and maintains exclusive operations hold.',
    evidenceHash:'b'.repeat(64),observedStart:now,observedEnd:now,issuedAt:now,expiresAt:now+120000}
  const envelope = {manifest:await new CompactSign(Buffer.from(JSON.stringify(manifest))).setProtectedHeader({alg:'EdDSA',typ:'cms-survey-cutover+jws'}).sign(privateKey)}
  const legacy = await fingerprint()
  assert.equal((await pool.query('SELECT epoch FROM survey_migration_state')).rows[0].epoch,0)
  const initialParity = await verify()
  assert.equal(initialParity.status,503)
  assert.deepEqual((await initialParity.json()).parity,{responses:3,evidence:0,changed:0,unmatched:3})
  const coursesBefore = (await pool.query('SELECT * FROM courses ORDER BY id')).rows
  const enrollmentsBefore = (await pool.query('SELECT * FROM enrollments ORDER BY id')).rows
  // Reconciliation is independent of fixture flags and synthetic learner setup.
  delete process.env.CMS_SURVEY_QA_FIXTURE_ENABLED
  delete process.env.CMS_SURVEY_QA_LEARNER_ID

  // Raw writers acquire relation locks before their trigger's advisory fence.
  // Hold a conflicting relation lock on a second connection; verify draining.
  const blocker = await pool.connect()
  await blocker.query('BEGIN')
  await blocker.query('LOCK TABLE survey_responses IN ROW EXCLUSIVE MODE')
  const short = {...manifest,issuedAt:Date.now(),expiresAt:Date.now()+1000}
  const shortEnvelope = {manifest:await new CompactSign(Buffer.from(JSON.stringify(short))).setProtectedHeader({alg:'EdDSA',typ:'cms-survey-cutover+jws'}).sign(privateKey)}
  let settled = false
  const waiting = surveyStagingReconcile(post(shortEnvelope)).then(r=>{settled=true;return r})
  await new Promise(resolve=>setTimeout(resolve,150))
  assert.equal(settled,false,'Cutover must wait for raw-writer relation locks')
  await new Promise(resolve=>setTimeout(resolve,1000))
  await blocker.query('ROLLBACK');blocker.release()
  assert.equal((await waiting).status,503,'Manifest expiring while draining refuses mutation')
  assert.deepEqual(await fingerprint(),legacy)
  // Missing or unrelated same-named catalog objects must never be dropped.
  await pool.query('ALTER INDEX user_course_stage_idx RENAME TO proof_original_index')
  const malformed = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,503)
  assert.deepEqual(await fingerprint(),malformed)
  await pool.query('ALTER INDEX proof_original_index RENAME TO user_course_stage_idx')

  // Force a late cutover audit failure to prove composition is atomic.
  const client = await pool.connect()
  try {
    await client.query(`CREATE FUNCTION proof_reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.operation='cutover' THEN RAISE EXCEPTION 'injected fixture failure'; END IF; RETURN NEW; END $$`)
    await client.query('CREATE TRIGGER proof_reject_fixture BEFORE INSERT ON survey_migration_audit FOR EACH ROW EXECUTE FUNCTION proof_reject_fixture()')
  } finally {client.release()}
  const failure = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,503)
  assert.deepEqual(await fingerprint(),failure,'Late cutover failure rolls back every new row and backfill audit')
  assert.equal((await pool.query("SELECT indpred IS NULL AS original FROM pg_index WHERE indexrelid='user_course_stage_idx'::regclass")).rows[0].original,true)
  // Drop only the trigger/function created by this disposable test, never live objects.
  await pool.query('DROP TRIGGER proof_reject_fixture ON survey_migration_audit')
  await pool.query('DROP FUNCTION proof_reject_fixture()')
  const [first,second] = await Promise.all([surveyStagingReconcile(post()),surveyStagingReconcile(post())])
  assert.equal(first.status,200);assert.equal(second.status,200)
  const result = await first.json()
  assert.deepEqual(await second.json(),result,'Concurrent POST returns stable parity evidence')
  assert.equal(result.parity.responses,3)
  assert.equal(result.parity.responses,result.parity.evidence)
  assert.ok(result.parity.evidence > 0)
  assert.equal(result.parity.unmatched,0);assert.equal(result.parity.changed,0)
  assert.deepEqual(Object.keys(result).sort(),['ok','parity'])
  assert.equal((await verify()).status,200,'Successful reconciliation resolves unmatched parity HTTP503')
  assert.deepEqual((await pool.query('SELECT * FROM courses ORDER BY id')).rows,coursesBefore,
    'Reconciliation never creates or edits courses')
  assert.deepEqual((await pool.query('SELECT * FROM enrollments ORDER BY id')).rows,enrollmentsBefore,
    'Reconciliation never creates or edits enrollments')
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM survey_assignments WHERE course_id=$1",[course.id])).rows[0].n,2,
    'Existing course receives compatibility survey placements')
  const seeded = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,200)
  assert.deepEqual(await fingerprint(),seeded,'Retry adds no revisions, evidence or audit and changes no records')
  assert.deepEqual((await pool.query('SELECT id,cms_survey_original(to_jsonb(r)) AS original FROM survey_responses r ORDER BY id')).rows,originals,'Every original legacy response row survives unchanged')
  await rollback(pool)
  const rolledBack = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,503)
  assert.deepEqual(await fingerprint(),rolledBack,'Never undo an operator rollback')
  console.log('PASS reconciliation real PostgreSQL: signed HTTP initial epoch-zero cutover and rollback, unchanged original rows/all-table fingerprints, atomic late-failure rollback, zero synthetic courses or enrollment changes, concurrent idempotent POST, parity HTTP200 and runtime placement reads')
} finally {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env,saved)
  payload.config.serverURL = serverURL
  await payload.destroy()
}
