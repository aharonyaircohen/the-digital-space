import assert from 'node:assert/strict'
import {readFile,stat} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {Pool} from 'pg'
import {backfill, cutover, rollback, dryRun, parity, insertLegacyResponse, surveyFence, canonical} from '../surveys/phase2.mjs'

const connectionString = process.env.CMS_PHASE2_TEST_DATABASE_URL
if (!connectionString || process.env.EMAIL_SENDING_ENABLED !== 'false' || !process.env.TMPDIR?.includes('cms-phase2-proof')) throw new Error('Owned disposable CMS Phase2 fixture environment required')
const url = new URL(connectionString)
if (url.hostname !== '127.0.0.1' || url.port !== '55473' || url.pathname !== '/cms_phase2') throw new Error('Disposable fixture URL required')
const pool = new Pool({connectionString, max: 8})
const groups = []
const ok = name => {groups.push(name); console.log(`PASS ${name}`)}
const q = [{kind: 'scale', label: 'Fixture scale', low: 'Low', high: 'High', key: 'scale'}, {kind: 'text', label: 'Fixture text', required: false}]
const divergent = [{...q[0], label: 'Historical divergent'}, q[1]]
const defaults = {before: {title: 'Before fixture', intro: '', thanks: '', submitLabel: 'Submit fixture'}, after: {title: 'After fixture', intro: '', thanks: '', submitLabel: 'Submit fixture'}}
try {
  // Refuse to overwrite any existing schema/data. This invocation owns every row.
  assert.equal((await pool.query("SELECT to_regclass('courses') AS existing")).rows[0].existing, null)
  await pool.query(`CREATE TABLE users(id serial PRIMARY KEY, role text DEFAULT 'learner', disabled boolean DEFAULT false, test_user boolean DEFAULT false, name text, email text);
    CREATE TABLE courses(id serial PRIMARY KEY,title text, survey_enabled boolean, survey_closing_enabled boolean, survey_required boolean,
    survey_questions jsonb,survey_questions_after jsonb,survey_after_opens_at timestamptz,
    survey_before_title text,survey_before_intro text,survey_before_thanks text,survey_before_submit_label text,
    survey_after_title text,survey_after_intro text,survey_after_thanks text,survey_after_submit_label text);
    CREATE TABLE lessons(id serial PRIMARY KEY,course_id integer REFERENCES courses(id));
    CREATE TYPE enum_survey_responses_stage AS ENUM('before','after');
    CREATE TABLE survey_responses(id serial PRIMARY KEY,user_id integer NOT NULL,course_id integer NOT NULL,stage enum_survey_responses_stage NOT NULL,
    questions jsonb NOT NULL,answers jsonb,preview boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT survey_responses_user_id_users_id_fk FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT survey_responses_course_id_courses_id_fk FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE CASCADE);
    CREATE UNIQUE INDEX user_course_stage_idx ON survey_responses(user_id,course_id,stage);
    CREATE TABLE enrollments(user_id integer REFERENCES users(id),course_id integer REFERENCES courses(id),revoked_at timestamptz);
    CREATE TABLE domain_events(id serial PRIMARY KEY,type text,user_id integer,course_id integer,idempotency_key text UNIQUE,payload jsonb)`)
  for (let i=0;i<12;i++) await pool.query('INSERT INTO users(test_user,name,email) VALUES($1,$2,$3)', [i===2, `Fixture ${i}`, `cms-phase2-${i}@example.test`])
  for (let i=0;i<3;i++) await pool.query(`INSERT INTO courses(title,survey_enabled,survey_closing_enabled,survey_required,survey_questions,survey_questions_after,survey_after_opens_at,survey_before_title,survey_before_intro,survey_after_title)
    VALUES($1,$2,true,false,$3,$4,'2040-01-01',NULL,'', '  Retained title  ')`, [`Course fixture ${i}`,i!==1,JSON.stringify(i===0?[{...q[0],label:'Current embedded definition'},q[1]]:q),i===2?null:'[]'])
  await pool.query('INSERT INTO lessons(course_id) VALUES(1),(1)')
  for (const [user,stage,questions,answers,preview] of [[1,'before',q,[3,'exact\nbytes'],false],[1,'after',q,[4,'after'],false],[2,'before',q,null,false],[3,'before',divergent,[1,'test'],false],[4,'before',divergent,[2,'preview'],true],[5,'before',divergent,[5,'historic'],false]]) {
    await pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview,created_at,updated_at) VALUES($1,1,$2,$3,$4,$5,'2025-01-02T03:04:05.123Z','2025-02-02T03:04:05.456Z')", [user,stage,JSON.stringify(questions),answers===null?null:JSON.stringify(answers),preview])
  }
  await pool.query('INSERT INTO enrollments(user_id,course_id) SELECT id,1 FROM users')
  const originalCounts=(await pool.query("SELECT course_id,stage,preview,answers IS NULL AS skipped,count(*)::int AS n FROM survey_responses GROUP BY course_id,stage,preview,answers IS NULL ORDER BY course_id,stage,preview,skipped")).rows
  const originals = (await pool.query('SELECT id,to_jsonb(r) AS original FROM survey_responses r ORDER BY id')).rows
  const coursesOriginal = (await pool.query('SELECT to_jsonb(c) AS original FROM courses c ORDER BY id')).rows
  await pool.query(await readFile(new URL('../surveys/phase2.sql',import.meta.url),'utf8'))
  await pool.query('INSERT INTO survey_migration_state(id,default_questions,default_envelopes) VALUES(1,$1,$2)', [JSON.stringify(q), JSON.stringify(defaults)])
  await pool.query(await readFile(new URL('../surveys/constraints.sql',import.meta.url),'utf8'))
  const collision=await pool.connect()
  try {
    await collision.query('BEGIN')
    const {rows:[course]}=await collision.query("INSERT INTO courses(title) VALUES('Collision fixture') RETURNING id")
    await collision.query("INSERT INTO surveys(slug,title,legacy_identity) VALUES($1,'Unrelated identity','not-legacy')",[`legacy-course-${course.id}-before`])
    await assert.rejects(collision.query('SELECT cms_survey_sync_course($1)',[course.id]),{code:'P0002'})
    await collision.query('ROLLBACK')
  } finally {collision.release()}
  assert.equal((await pool.query("SELECT indpred IS NULL AS intact FROM pg_index WHERE indexrelid='user_course_stage_idx'::regclass")).rows[0].intact,true)
  await assert.rejects(cutover(pool),/Retire all old app writers/)
  await assert.rejects(rollback(pool),/No successful survey cutover/)
  assert.equal((await pool.query('SELECT epoch FROM survey_migration_state WHERE id=1')).rows[0].epoch,0)
  const old=await pool.connect()
  try {
    await old.query('BEGIN')
    const oldInsert="INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview) VALUES($1,3,'before',$2,$3,$4) ON CONFLICT(user_id,course_id,stage) DO NOTHING"
    assert.equal((await old.query(oldInsert,[10,JSON.stringify(q),null,false])).rowCount,1)
    assert.equal((await old.query(oldInsert,[10,JSON.stringify(q),'[4]',false])).rowCount,0)
    assert.equal((await old.query(oldInsert,[11,JSON.stringify(q),'[4]',true])).rowCount,1)
    assert.equal((await old.query(oldInsert,[12,JSON.stringify(q),'[4]',false])).rowCount,1)
    const {rows:[retained]}=await old.query("SELECT r.legacy_course_stage,r.status,e.original_row=cms_survey_original(to_jsonb(r)) AS same FROM survey_responses r JOIN survey_migration_evidence e ON e.response_id=r.id WHERE user_id=10")
    assert.deepEqual(retained,{legacy_course_stage:true,status:'skipped',same:true})
    assert.equal((await old.query("SELECT count(*)::int AS n FROM survey_responses WHERE course_id=3 AND legacy_course_stage AND answers IS NOT NULL AND NOT preview")).rows[0].n,1)
    await old.query('SAVEPOINT freeze_probe')
    await assert.rejects(old.query("UPDATE courses SET survey_before_title='must freeze' WHERE id=3"),{code:'23514'})
    await old.query('ROLLBACK TO freeze_probe')
    await old.query('ROLLBACK')
  } finally {old.release()}
  ok('actual additive SQL migration with legacy fixtures')
  const beforeDry = (await pool.query('SELECT count(*)::int AS n FROM survey_migration_audit')).rows[0].n
  const firstManifest=[]
  const manifest1=await dryRun(pool,{batchSize:1,write:async row=>firstManifest.push(row)})
  const manifest2=await dryRun(pool,{batchSize:2})
  assert.deepEqual(manifest1,manifest2)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM survey_migration_audit')).rows[0].n,beforeDry)
  assert.equal(firstManifest[0].raw.survey_before_title,null)
  assert.equal(firstManifest[0].raw.survey_before_intro,'')
  assert.deepEqual(firstManifest[0].raw.survey_questions_after,[])
  assert.equal(firstManifest[0].afterInherits,true)
  assert.equal(firstManifest[0].afterOpensAtRuntime,'ignored')
  const manifestPath=`${process.env.TMPDIR}/manifest-${process.pid}-${Date.now()}.jsonl`
  const cli=await promisify(execFile)(process.execPath,['surveys/phase2-cli.mjs','dry-run',manifestPath],{env:process.env})
  assert.deepEqual(JSON.parse(cli.stdout),manifest1)
  assert.equal((await stat(manifestPath)).mode & 0o777,0o600)
  assert.equal((await readFile(manifestPath,'utf8')).trim().split('\n').length,9)
  ok('read-only deterministic bounded manifest preserving null/empty/array/date')
  let batches=0
  while (!(await backfill(pool,{batchSize:2})).done) assert.ok(++batches<20)
  const proof=await parity(pool)
  assert.deepEqual(proof,{responses:6,evidence:6,changed:0,unmatched:0})
  assert.deepEqual((await pool.query("SELECT course_id,stage,preview,status='skipped' AS skipped,count(*)::int AS n FROM survey_responses GROUP BY course_id,stage,preview,status ORDER BY course_id,stage,preview,skipped")).rows,originalCounts)
  for (const row of originals) assert.deepEqual((await pool.query('SELECT cms_survey_original(to_jsonb(r)) AS original FROM survey_responses r WHERE id=$1',[row.id])).rows[0].original,row.original)
  assert.deepEqual((await pool.query('SELECT to_jsonb(c) AS original FROM courses c ORDER BY id')).rows,coursesOriginal)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM survey_revisions WHERE envelope_provenance='unknown-historical-envelope'")).rows[0].n,3)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM survey_revisions WHERE envelope_provenance='current-embedded-envelope' AND raw_questions->0->>'label'='Current embedded definition'")).rows[0].n,2)
  const inherited=(await pool.query("SELECT r.raw_questions,a.legacy_source FROM survey_assignments a JOIN survey_revisions r ON r.id=a.revision_id WHERE a.key='legacy-course-1-after'")).rows[0]
  assert.deepEqual(inherited.raw_questions,q);assert.deepEqual(inherited.legacy_source.survey_questions_after,[])
  const revisionsBefore=(await pool.query('SELECT count(*)::int AS n FROM survey_revisions')).rows[0].n
  assert.equal((await backfill(pool,{batchSize:2})).done,true)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM survey_revisions')).rows[0].n,revisionsBefore)
  assert.deepEqual(await dryRun(pool,{batchSize:3}),manifest1)
  await pool.query("UPDATE courses SET survey_required=true,survey_enabled=true,survey_before_title='Changed between batches' WHERE id=2")
  await assert.rejects(cutover(pool,{oldWritersRetired:true}),/Course backfill incomplete/)
  assert.equal((await pool.query("SELECT indpred IS NULL AS intact FROM pg_index WHERE indexrelid='user_course_stage_idx'::regclass")).rows[0].intact,true)
  while(!(await backfill(pool,{batchSize:1})).done) {}
  assert.equal((await pool.query("SELECT required FROM survey_assignments WHERE key='legacy-course-2-before'")).rows[0].required,true)
  await pool.query("UPDATE courses SET survey_required=false,survey_enabled=false,survey_before_title=NULL WHERE id=2")
  while(!(await backfill(pool,{batchSize:1})).done) {}
  ok('ALL ROW hashes/counts, skip, preview, test, inherited and divergent snapshots; repeated backfill and dry-run')
  const a=(await pool.query("SELECT * FROM survey_assignments WHERE key='legacy-course-1-before'")).rows[0]
  const r=(await pool.query('SELECT * FROM survey_revisions WHERE id=$1',[a.revision_id])).rows[0]
  await assert.rejects(pool.query("SELECT cms_survey_revision($1,'[]'::jsonb,'{}'::jsonb,'invalid')",[a.survey_id]),/Invalid survey question schema/)
  await assert.rejects(pool.query("UPDATE survey_revisions SET title='tamper' WHERE id=$1",[r.id]),/Immutable/)
  await assert.rejects(pool.query("UPDATE survey_migration_evidence SET original_hash='tamper'"),/Immutable/)
  await assert.rejects(pool.query("UPDATE survey_responses SET answers='[]' WHERE id=1"),/Immutable/)
  await assert.rejects(pool.query('DELETE FROM users WHERE id=1'),/foreign key/)
  await assert.rejects(pool.query('DELETE FROM courses WHERE id=1'),/foreign key/)
  await assert.rejects(pool.query('TRUNCATE survey_responses CASCADE'),/Immutable/)
  await assert.rejects(pool.query("UPDATE survey_assignments SET key='renamed' WHERE id=$1",[a.id]),/Immutable assignment key/)
  await assert.rejects(pool.query("UPDATE surveys SET slug='renamed' WHERE id=$1",[a.survey_id]),/Immutable survey slug/)
  ok('published revisions and original evidence immutable; direct SQL RESTRICT and truncate guards')
  await assert.rejects(pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,assignment_id,revision_id) VALUES(9,1,'before',$1,$2,$3)",[JSON.stringify(q),a.id,r.id]),/require successful cutover/)
  const {surveyReportCountsCte}=await import('../surveys/report-sql.ts')
  const report=async()=> (await pool.query(`WITH ${surveyReportCountsCte} SELECT * FROM survey_report_counts WHERE course_id=1`,[1])).rows
  const reportBefore=await report()
  assert.equal(reportBefore[0].before_count,2);assert.equal(reportBefore[0].after_count,1)
  const writer=await pool.connect()
  try {
    await writer.query('BEGIN')
    await writer.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview) VALUES(6,1,'before',$1,$2,false) ON CONFLICT(user_id,course_id,stage) DO NOTHING",[JSON.stringify(q),JSON.stringify([2,'concurrent'])])
    const switchPromise=cutover(pool,{oldWritersRetired:true})
    void switchPromise.catch(()=>{})
    let waiting=false
    for(let attempt=0;attempt<100&&!waiting;attempt++) {
      waiting=(await pool.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event='advisory' AND query=$1) AS waiting",[surveyFence])).rows[0].waiting
      if(!waiting) await delay(10)
    }
    assert.equal(waiting,true,'cutover must already be waiting behind uncommitted submission')
    await writer.query('COMMIT')
    await switchPromise
  } finally {await writer.query('ROLLBACK');writer.release()}
  for (let lesson=1;lesson<=2;lesson++) {
    const {rows:[placement]}=await pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,lesson_id,stage) VALUES($1,$2,$3,'lesson',1,$4,'before') RETURNING id",[`lesson-${lesson}`,a.survey_id,r.id,lesson])
    const args=[placement.id,r.id,JSON.stringify(q)]
    await pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,assignment_id,revision_id) VALUES(1,1,'before',$3,'[2,\"lesson\"]',$1,$2)",args)
    await assert.rejects(pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,assignment_id,revision_id) VALUES(1,1,'before',$3,'[3,\"replay\"]',$1,$2)",args),{code:'23505'})
  }
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM survey_responses WHERE user_id=1 AND course_id=1 AND stage='before'")).rows[0].n,3)
  const {rows:[predicate]}=await pool.query("SELECT pg_get_expr(indpred,indrelid) AS predicate FROM pg_index WHERE indexrelid='user_course_stage_idx'::regclass")
  assert.match(predicate.predicate,/legacy_course_stage IS TRUE/);assert.match(predicate.predicate,/course_id IS NOT NULL/);assert.match(predicate.predicate,/before.*after/)
  await assert.rejects(pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,stage) VALUES('duplicate-course',$1,$2,'course',1,'before')",[a.survey_id,r.id]),{code:'23505'})
  await assert.rejects(pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,lesson_id,stage) VALUES('bad-lesson',$1,$2,'lesson',2,1,'after')",[a.survey_id,r.id]),/Lesson course/)
  const {rows:[standalone]}=await pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,standalone_slug,stage,audience) VALUES('standalone-fixture',$1,$2,'standalone','fixture','custom','authenticated') RETURNING id",[a.survey_id,r.id])
  await pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,assignment_id,revision_id) VALUES(8,NULL,'custom',$3,'[1,\"standalone\"]',$1,$2)",[standalone.id,r.id,JSON.stringify(q)])
  await assert.rejects(pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,standalone_slug,stage) VALUES('invalid-shape',$1,$2,'standalone',1,'bad','custom')",[a.survey_id,r.id]),{code:'23514'})
  await assert.rejects(pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,standalone_slug,stage,opens_at,closes_at) VALUES('invalid-window',$1,$2,'standalone','bad-window','custom','2030-01-02','2030-01-01')",[a.survey_id,r.id]),{code:'23514'})
  const {rows:[otherSurvey]}=await pool.query("INSERT INTO surveys(slug,title) VALUES('other-fixture-survey','Other fixture') RETURNING id")
  const {rows:[otherRevision]}=await pool.query("SELECT cms_survey_revision($1,$2,'{}'::jsonb,'current-embedded-envelope') AS id",[otherSurvey.id,JSON.stringify(q)])
  await assert.rejects(pool.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,standalone_slug,stage) VALUES('wrong-survey',$1,$2,'standalone','wrong-survey','custom')",[a.survey_id,otherRevision.id]),/Published revision required/)
  const restrict=(await pool.query("SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='survey_responses'::regclass AND contype='f' AND confdeltype='r'")).rows[0].n
  assert.equal(restrict,4)
  ok('exact partial legacy uniqueness allows course plus two lesson-before responses; per-assignment replay rejected')
  assert.equal((await parity(pool)).unmatched,0)
  const afterCount=(await pool.query('SELECT count(*)::int AS n FROM survey_responses')).rows[0].n
  await assert.rejects(pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions) VALUES(7,1,'before',$1)",[JSON.stringify(q)]),/references required/)
  await assert.rejects(pool.query("UPDATE courses SET survey_required=true WHERE id=1"),/read-only/)
  await insertLegacyResponse(pool,{userId:7,courseId:1,stage:'before',questions:q,answers:null,preview:false})
  assert.equal((await pool.query('SELECT status FROM survey_responses WHERE user_id=7')).rows[0].status,'skipped')
  assert.equal((await parity(pool)).changed,0)
  assert.equal((await dryRun(pool)).responses,afterCount+1)
  assert.equal((await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name='survey_responses' AND column_name='assignment_id'")).rows[0].is_nullable,'NO')
  const beforeRollback=(await pool.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows
  await rollback(pool)
  assert.equal((await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name='survey_responses' AND column_name='assignment_id'")).rows[0].is_nullable,'NO')
  await assert.rejects(pool.query("INSERT INTO survey_responses(user_id,course_id,stage,questions) VALUES(9,1,'after',$1)",[JSON.stringify(q)]),/references required/)
  assert.deepEqual((await pool.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows,beforeRollback)
  assert.deepEqual((await pool.query('SELECT to_jsonb(c) AS original FROM courses c ORDER BY id')).rows,coursesOriginal)
  await cutover(pool,{oldWritersRetired:true})
  assert.deepEqual((await pool.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows,beforeRollback)
  ok('concurrent exact old-app write/cutover, required references, skip mirror, lossless rollback and recutover')
  const {rows:[created]}=await pool.query("INSERT INTO courses(title,survey_enabled,survey_closing_enabled,survey_required) VALUES('Post-cutover SQL fixture',true,true,true) RETURNING id")
  const placements=async()=>(await pool.query('SELECT to_jsonb(a) AS row FROM survey_assignments a WHERE course_id=$1 ORDER BY stage',[created.id])).rows
  const provisioned=await placements()
  assert.equal(provisioned.length,2)
  await pool.query('SELECT cms_survey_sync_course($1)',[created.id])
  assert.deepEqual(await placements(),provisioned)
  await insertLegacyResponse(pool,{userId:1,courseId:created.id,stage:'before',questions:q,answers:[3,'new course'],preview:false})
  assert.equal((await parity(pool)).unmatched,0)
  await rollback(pool)
  assert.deepEqual(await placements(),provisioned)
  await cutover(pool,{oldWritersRetired:true})
  assert.deepEqual(await placements(),provisioned)
  // Fail the second placement: neither the course nor first-stage writes commit.
  const atomic=await pool.connect()
  let failedId
  try {
    await atomic.query('BEGIN')
    failedId=(await atomic.query("SELECT nextval(pg_get_serial_sequence('courses','id'))::int AS id")).rows[0].id
    await atomic.query("INSERT INTO surveys(slug,title,legacy_identity) VALUES($1,'Unrelated fixture','not-legacy')",[`legacy-course-${failedId}-after`])
    await assert.rejects(atomic.query("INSERT INTO courses(id,title) VALUES($1,'Atomic provisioning fixture')",[failedId]),{code:'P0002'})
  } finally {await atomic.query('ROLLBACK');atomic.release()}
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM courses WHERE id=$1',[failedId])).rows[0].n,0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM survey_assignments WHERE course_id=$1',[failedId])).rows[0].n,0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM surveys WHERE slug LIKE $1',[`legacy-course-${failedId}-%`])).rows[0].n,0)
  ok('post-cutover SQL course provisioning is atomic, idempotent and rollback-safe')
  assert.equal(canonical({b:[],a:null}),canonical({a:null,b:[]}))
  console.log(`PASS ${groups.length} behavioral PostgreSQL acceptance groups`)
} finally {await pool.end()}
