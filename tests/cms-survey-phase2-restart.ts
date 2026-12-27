import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
import {parity,cutover} from '../surveys/phase2.mjs'
import {defaultQuestions} from '../surveys/domain.ts'
import {readLearnerSurvey,readableLessonCourses,submitSurvey} from '../surveys/postgres.ts'

const url=new URL(process.env.DATABASE_URL || '')
if(url.hostname!=='127.0.0.1'||url.port!=='55473'||url.pathname!=='/cms_phase2_runtime'
 || !process.env.TMPDIR?.includes('cms-phase2-proof') || process.env.EMAIL_SENDING_ENABLED!=='false') throw new Error('Owned restart fixture only')
const payload=await getPayload({config})
try {
 const db=await payload.db.pool.connect()
 try {
  const {rows:[fixture]}=await db.query("SELECT proof FROM survey_migration_audit WHERE operation='restart-fixture' ORDER BY id DESC LIMIT 1")
  assert.ok(fixture,'Completed owned runtime fixture required')
  assert.deepEqual(await parity(db),fixture.proof,'Every original response hash/count survives restart')
  const {rows:columns}=await db.query("SELECT attnotnull FROM pg_attribute WHERE attrelid='survey_responses'::regclass AND attname IN ('assignment_id','revision_id','definition_hash','status','context_snapshot')")
  assert.equal(columns.length,5)
  assert.ok(columns.every(column=>column.attnotnull),'Successful cutover NOT NULL remains after rollback and restart')
  const probes=[
   "INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,stage) SELECT 'restart-duplicate-course',survey_id,revision_id,target_type,course_id,stage FROM survey_assignments WHERE target_type='course' AND stage='before' LIMIT 1",
   "INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,lesson_id,stage) SELECT 'restart-duplicate-lesson',survey_id,revision_id,target_type,course_id,lesson_id,stage FROM survey_assignments WHERE target_type='lesson' LIMIT 1",
   'INSERT INTO survey_revisions(survey_id,revision,status,questions,raw_questions,envelope_provenance,schema_hash) SELECT survey_id,revision,status,questions,raw_questions,envelope_provenance,schema_hash FROM survey_revisions LIMIT 1',
  ]
  for(const sql of probes) {
   await db.query('BEGIN')
   try {await assert.rejects(db.query(sql),{code:'23505'})} finally {await db.query('ROLLBACK')}
  }
  assert.equal((await db.query("SELECT count(*)::int AS n FROM (SELECT user_id,course_id,stage FROM survey_responses GROUP BY 1,2,3 HAVING count(*)=3) r")).rows[0].n,1)
  // Runtime fixture left the base PR's resolver and no INSERT trigger installed.
  // Startup must reconcile those definitions despite the existing hash marker.
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='courses'::regclass AND tgname='cms_survey_provision_course'")).rows[0].n,1)
  const pinned=(await db.query('SELECT to_jsonb(a) AS row FROM survey_assignments a ORDER BY id')).rows
  const retained=(await db.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows
  await cutover(payload.db.pool,{oldWritersRetired:true})
  assert.deepEqual((await db.query('SELECT to_jsonb(a) AS row FROM survey_assignments a ORDER BY id')).rows,pinned)
  assert.deepEqual((await db.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows,retained)
  const course=await payload.create({collection:'courses',data:{title:'Upgraded startup course fixture',format:'document',state:'draft',surveyEnabled:true,surveyRequired:true,surveyQuestions:defaultQuestions}})
  const body={root:{type:'root',version:1,children:[{type:'paragraph',version:1,children:[{type:'text',version:1,text:'Fixture'}]}],direction:null,format:'' as const,indent:0}}
  await payload.create({collection:'lessons',data:{course:course.id,title:'Upgraded startup lesson fixture',position:1,state:'published',body}})
  await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
  const actor=(await db.query("SELECT id,role FROM users WHERE email='phase2-runtime-0@example.test'")).rows[0]
  await payload.create({collection:'enrollments',data:{user:actor.id,course:course.id}})
  assert.equal((await db.query('SELECT count(*)::int AS n FROM survey_assignments WHERE course_id=$1',[course.id])).rows[0].n,2)
  const form=await readLearnerSurvey(payload.db.pool,actor.id,course.id)
  assert.ok(form?.showBefore)
  assert.equal((await readableLessonCourses(payload.db.pool,actor.id)).includes(course.id),false)
  assert.equal(await submitSurvey(payload.db.pool,actor,course.id,'before',{skip:false,answers:[3],version:form.versions.before}),'ok')
  assert.equal((await readableLessonCourses(payload.db.pool,actor.id)).includes(course.id),true)
  const proof=await parity(db)
  await db.query("INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof) SELECT 'restart-fixture',checkpoint,epoch,$1 FROM survey_migration_state WHERE id=1",[JSON.stringify(proof)])
  console.log('PASS existing Phase2 schema startup upgrade provisions assignments, submits and resolves required gate without changing pinned evidence')
  console.log('PASS repeated same-DB Payload restart retains all response hashes, course/lesson/revision uniqueness and post-cutover NOT NULL through rollback')
 } finally {db.release()}
} finally {await payload.destroy()}
