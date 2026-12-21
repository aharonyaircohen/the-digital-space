import {SurveyFixtureLearnerError} from '../staging/survey-fixture.ts'
import {reconcileStagingSurveys} from '../staging/survey-reconciliation.ts'
import {generateKeyPair, exportSPKI, CompactSign} from 'jose'
import {stagingIdentity} from '../staging/survey-operations.mjs'
import assert from 'node:assert/strict'
import {getPayload, type PayloadRequest} from 'payload'
import config from '../payload.config.ts'
import {defaultQuestions} from '../surveys/domain.ts'
import {rollback} from '../surveys/phase2.mjs'
import {surveyStagingReconcile, surveyParityVerification} from '../surveys/verification-endpoints.ts'
import {readPlacement} from '../surveys/runtime.ts'

const database = new URL(process.env.DATABASE_URL || '')
if (database.hostname !== '127.0.0.1' || database.port !== '55473'
  || database.pathname !== '/course_hub_private_preview_db'
  || !process.env.TMPDIR?.includes('cms-phase2-proof') || process.env.EMAIL_SENDING_ENABLED !== 'false') {
  throw new Error('Owned disposable reconciliation proof only')
}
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
  const disabled = await payload.create({collection:'users',data:{email:'disabled-fixture@example.test',
    password:'Disposable fixture password 123!',name:'Fixture',role:'learner',testUser:true,disabled:true}})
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
    DATABASE_URL:'postgres://fixture:fixture@dpg-dc3hje8u01pc73em9lh0-a/course_hub_private_preview_db',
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
  assert.equal(await readPlacement(pool,learner.id,{standaloneSlug:'cms-phase3-qa'}),null,
    'Rolled-back or unseeded fixture has no survey placement')
  // A testUser flag alone does not make an external mailbox a fixture identity.
  // Exercise the real query and transaction; no response lock/backfill/DDL may run.
  for (const id of [external.id, disabled.id, nonsynthetic.id, admin.id, 2147483647]) {
    process.env.CMS_SURVEY_QA_LEARNER_ID = String(id)
    const queries: string[] = []
    const observedPool = {connect: async () => {
      const client = await pool.connect()
      return new Proxy(client, {get(target, property) {
        if (property === 'query') return (...args: Parameters<typeof client.query>) => {
          queries.push(String(args[0])); return Reflect.apply(target.query, target, args)
        }
        const value = Reflect.get(target, property, target)
        return typeof value === 'function' ? value.bind(target) : value
      }})
    }} as typeof pool
    await assert.rejects(reconcileStagingSurveys(observedPool,admin.id,process.env,envelope), SurveyFixtureLearnerError)
    assert.ok(queries.some(sql=>sql.includes("email ~ '^[^@]+@example[.](test|invalid)$'")))
    assert.ok(!queries.some(sql=>/LOCK TABLE|cms_survey_sync_course|cms_survey_revision|INSERT|UPDATE|ALTER|DROP|CREATE/.test(sql)),
      'Invalid learner must fail before response lock, backfill, audit or DDL')
    assert.equal(queries.at(-1),'ROLLBACK')
    const response = await surveyStagingReconcile(post())
    assert.equal(response.status,503)
    assert.deepEqual(await response.json(),{error:'Staging reconciliation unavailable',reason:'synthetic-learner-required'})
    assert.deepEqual(await fingerprint(),legacy,'Preflight refusal preserves every table at epoch zero')
    assert.equal((await pool.query("SELECT indpred IS NULL AS original FROM pg_index WHERE indexrelid='user_course_stage_idx'::regclass")).rows[0].original,true)
  }
  process.env.CMS_SURVEY_QA_LEARNER_ID = String(learner.id)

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

  // Force a failure after the fixture's inserts to prove composition is atomic.
  const client = await pool.connect()
  try {
    await client.query(`CREATE FUNCTION proof_reject_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.operation='staging-qa-fixture' THEN RAISE EXCEPTION 'injected fixture failure'; END IF; RETURN NEW; END $$`)
    await client.query('CREATE TRIGGER proof_reject_fixture BEFORE INSERT ON survey_migration_audit FOR EACH ROW EXECUTE FUNCTION proof_reject_fixture()')
  } finally {client.release()}
  const failure = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,503)
  assert.deepEqual(await fingerprint(),failure,'Late fixture failure rolls back every new row and backfill audit')
  assert.equal((await pool.query("SELECT indpred IS NULL AS original FROM pg_index WHERE indexrelid='user_course_stage_idx'::regclass")).rows[0].original,true)
  // Drop only the trigger/function created by this disposable test, never live objects.
  await pool.query('DROP TRIGGER proof_reject_fixture ON survey_migration_audit')
  await pool.query('DROP FUNCTION proof_reject_fixture()')
  const [first,second] = await Promise.all([surveyStagingReconcile(post()),surveyStagingReconcile(post())])
  assert.equal(first.status,200);assert.equal(second.status,200)
  const result = await first.json()
  assert.deepEqual(await second.json(),result,'Concurrent POST returns stable fixture identities')
  assert.equal(result.parity.responses,3)
  assert.equal(result.parity.responses,result.parity.evidence)
  assert.ok(result.parity.evidence > 0)
  assert.equal(result.parity.unmatched,0);assert.equal(result.parity.changed,0)
  assert.ok(![1,2,3,17530,17532].includes(result.courseId))
  assert.equal((await verify()).status,200,'Successful reconciliation resolves unmatched parity HTTP503')
  assert.ok(await readPlacement(pool,learner.id,{standaloneSlug:'cms-phase3-qa'}),'Successful fixture provides the previously missing survey placement')
  assert.ok(await readPlacement(pool,learner.id,{assignment:result.lessonAssignmentId}))
  assert.equal(await readPlacement(pool,nonsynthetic.id,{assignment:result.lessonAssignmentId}),null)
  const seeded = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,200)
  assert.deepEqual(await fingerprint(),seeded,'Retry adds no revisions, evidence or audit and changes no records')
  assert.deepEqual((await pool.query('SELECT id,cms_survey_original(to_jsonb(r)) AS original FROM survey_responses r ORDER BY id')).rows,originals,'Every original legacy response row survives unchanged')
  await rollback(pool)
  const rolledBack = await fingerprint()
  assert.equal((await surveyStagingReconcile(post())).status,503)
  assert.deepEqual(await fingerprint(),rolledBack,'Never undo an operator rollback')
  console.log('PASS reconciliation real PostgreSQL: signed HTTP initial epoch-zero cutover and rollback, unchanged original rows/all-table fingerprints, atomic late-failure rollback, synthetic-only seed, concurrent idempotent POST, parity HTTP200 and runtime placement reads')
} finally {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
  Object.assign(process.env,saved)
  payload.config.serverURL = serverURL
  await payload.destroy()
}
