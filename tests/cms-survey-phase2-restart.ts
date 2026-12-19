import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
import {parity} from '../surveys/phase2.mjs'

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
  console.log('PASS repeated same-DB Payload restart retains all response hashes, course/lesson/revision uniqueness and post-cutover NOT NULL through rollback')
 } finally {db.release()}
} finally {await payload.destroy()}
