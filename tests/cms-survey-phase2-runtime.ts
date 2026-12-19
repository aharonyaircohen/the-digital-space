import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
import {defaultQuestions} from '../surveys/domain.ts'
import {readLearnerSurvey, readSurveyReport, readLearnerSurveyComparison, readableLessonCourses, submitSurvey} from '../surveys/postgres.ts'
import {backfill,cutover,rollback,parity} from '../surveys/phase2.mjs'

const url=new URL(process.env.DATABASE_URL || '')
if(url.hostname!=='127.0.0.1'||url.port!=='55473'||url.pathname!=='/cms_phase2_runtime'||!process.env.TMPDIR?.includes('cms-phase2-proof')||process.env.EMAIL_SENDING_ENABLED!=='false') throw new Error('Owned runtime fixture only')
const payload=await getPayload({config})
const db=payload.db.pool
try {
 const course=await payload.create({collection:'courses',data:{title:'Phase2 runtime fixture',format:'document',state:'draft',surveyEnabled:true,surveyClosingEnabled:true,surveyRequired:false,surveyQuestions:defaultQuestions,surveyQuestionsAfter:[]}})
 const body={root:{type:'root',version:1,children:[{type:'paragraph',version:1,children:[{type:'text',version:1,text:'Fixture'}]}],direction:null,format:'' as const,indent:0}}
 await payload.create({collection:'lessons',data:{course:course.id,title:'Fixture',position:1,state:'published',body}})
 await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
 await payload.create({collection:'users',data:{password:'Owned fixture password 123!',role:'admin',email:'phase2-runtime-admin@example.test',name:'Fixture',disabled:false,testUser:true}})
 const actors: {id:number;role:string}[]=[]
 for(let i=0;i<5;i++) {
  const user=await payload.create({collection:'users',data:{password:'Owned fixture password 123!',role:'learner',email:`phase2-runtime-${i}@example.test`,name:'Fixture',disabled:false,testUser:i===4}})
  await payload.create({collection:'enrollments',data:{user:user.id,course:course.id}})
  actors.push({id:user.id,role:'learner'})
 }
 // The exact pre-expansion binary INSERT: no provenance flag or index predicate.
 const oldInsert=async (actor:number,stage:string,answers:number[]|null,preview=false)=>db.query(
  'INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id,course_id,stage) DO NOTHING',
  [actors[actor].id,course.id,stage,JSON.stringify(defaultQuestions),answers===null?null:JSON.stringify(answers),preview])
 const originalForms=await Promise.all(actors.map(actor=>readLearnerSurvey(db,actor.id,course.id)))
 assert.ok(originalForms[0]?.showBefore)
 assert.equal(originalForms[0]?.allowSkip,true)
 assert.deepEqual(await readableLessonCourses(db,actors[0].id),[])
 const form=originalForms[0]!
 assert.equal((await oldInsert(0,'before',[3])).rowCount,1)
 assert.equal((await oldInsert(0,'before',[5])).rowCount,0)
 assert.equal((await oldInsert(0,'after',[4])).rowCount,1)
 assert.equal((await oldInsert(1,'before',null)).rowCount,1)
 assert.equal((await oldInsert(4,'before',[2])).rowCount,1)
 assert.equal((await db.query('SELECT count(*)::int AS n FROM survey_responses WHERE legacy_course_stage AND assignment_id IS NOT NULL')).rows[0].n,4)
 await assert.rejects(db.query("UPDATE courses SET survey_before_title='frozen old writer' WHERE id=$1",[course.id]),{code:'23514'})
 assert.equal(await submitSurvey(db,actors[0],course.id,'before',{skip:false,answers:[3],version:form.versions.before}),'ok')
 assert.equal(await submitSurvey(db,actors[0],course.id,'after',{skip:false,answers:[4],version:form.versions.after}),'ok')
 assert.equal(await submitSurvey(db,actors[1],course.id,'before',{skip:true,answers:null,version:null}),'ok')
 assert.equal(await submitSurvey(db,actors[4],course.id,'before',{skip:false,answers:[2],version:form.versions.before}),'ok')
 // Old readers have no provenance predicate. During expansion they must agree
 // with the replacement readers, including a null-answer skip resolving the gate.
 const oldState=async(userId:number)=>(await db.query(`SELECT
  EXISTS(SELECT 1 FROM survey_responses WHERE user_id=$1 AND course_id=$2 AND stage='before') AS before_resolved,
  EXISTS(SELECT 1 FROM survey_responses WHERE user_id=$1 AND course_id=$2 AND stage='after') AS after_submitted`,[userId,course.id])).rows[0]
 for(const actor of actors) {
  const old=await oldState(actor.id),compat=await readLearnerSurvey(db,actor.id,course.id)
  assert.equal(compat?.beforeResolved,old.before_resolved)
  assert.equal(compat?.afterSubmitted,old.after_submitted)
  assert.equal((await readableLessonCourses(db,actor.id)).includes(course.id),old.before_resolved)
 }
 const {rows:[oldCounts]}=await db.query(`SELECT
  count(*) FILTER(WHERE stage='before' AND answers IS NOT NULL AND NOT preview AND NOT u.test_user)::int AS before_count,
  count(*) FILTER(WHERE stage='after' AND answers IS NOT NULL AND NOT preview AND NOT u.test_user)::int AS after_count
  FROM survey_responses r JOIN users u ON u.id=r.user_id WHERE course_id=$1`,[course.id])
 const {surveyReportCountsCte}=await import('../surveys/report-sql.ts')
 const {rows:[compatCounts]}=await db.query(`WITH ${surveyReportCountsCte} SELECT before_count,after_count FROM survey_report_counts WHERE course_id=$1`,[course.id])
 assert.deepEqual(compatCounts,oldCounts)
 const beforeForms=await Promise.all(actors.map(actor=>readLearnerSurvey(db,actor.id,course.id)))
 const beforeReport=await readSurveyReport(db,course.id)
 const beforeComparison=await readLearnerSurveyComparison(db,actors[0],course.id)
 const beforeGate=await readableLessonCourses(db,actors[0].id)
 while(!(await backfill(db,{batchSize:1})).done) { /* bounded checkpoints */ }
 const {rows:[beforeAssignment]}=await db.query("SELECT * FROM survey_assignments WHERE key=$1",[`legacy-course-${course.id}-before`])
 const {rows:[afterAssignment]}=await db.query("SELECT * FROM survey_assignments WHERE key=$1",[`legacy-course-${course.id}-after`])
 await assert.rejects(db.query('UPDATE surveys SET current_revision_id=$1 WHERE id=$2',[afterAssignment.revision_id,beforeAssignment.survey_id]),{code:'23503'})
 await assert.rejects(db.query("UPDATE survey_assignments SET audience='invalid' WHERE id=$1",[beforeAssignment.id]),{code:'23514'})
 await cutover(db,{oldWritersRetired:true})
 assert.deepEqual(await Promise.all(actors.map(actor=>readLearnerSurvey(db,actor.id,course.id))),beforeForms)
 assert.deepEqual(await readSurveyReport(db,course.id),beforeReport)
 assert.deepEqual(await readLearnerSurveyComparison(db,actors[0],course.id),beforeComparison)
 assert.deepEqual(await readableLessonCourses(db,actors[0].id),beforeGate)
 assert.deepEqual(await Promise.all(Array.from({length:4},()=>submitSurvey(db,actors[2],course.id,'before',{skip:false,answers:[1],version:form.versions.before}))),Array(4).fill('ok'))
 assert.equal((await db.query('SELECT count(*)::int AS n FROM survey_responses WHERE user_id=$1',[actors[2].id])).rows[0].n,1)
 assert.equal((await db.query('SELECT count(*)::int AS n FROM domain_events WHERE user_id=$1',[actors[2].id])).rows[0].n,1)
 assert.equal((await db.query('SELECT count(*)::int AS n FROM domain_events WHERE user_id=$1',[actors[4].id])).rows[0].n,0)
 await Promise.all([submitSurvey(db,actors[3],course.id,'before',{skip:false,answers:[5],version:form.versions.before}),cutover(db,{oldWritersRetired:true})])
 assert.equal((await parity(db)).unmatched,0)
 // Regression: retained Admin course creation must work after the selector switch.
 const newCourse=await payload.create({collection:'courses',data:{title:'Post-cutover course fixture',format:'document',state:'draft',surveyEnabled:true,surveyClosingEnabled:true,surveyRequired:true,surveyQuestions:defaultQuestions,surveyQuestionsAfter:[]}})
 await payload.create({collection:'lessons',data:{course:newCourse.id,title:'Post-cutover lesson fixture',position:1,state:'published',body}})
 await payload.update({collection:'courses',id:newCourse.id,data:{state:'published'}})
 await payload.create({collection:'enrollments',data:{user:actors[0].id,course:newCourse.id}})
 const placements=async()=>(await db.query('SELECT to_jsonb(a) AS row FROM survey_assignments a WHERE course_id=$1 ORDER BY stage',[newCourse.id])).rows
 const provisioned=await placements()
 assert.equal(provisioned.length,2,'course INSERT must atomically provision both assignments after cutover')
 await db.query('SELECT cms_survey_sync_course($1)',[newCourse.id])
 assert.deepEqual(await placements(),provisioned,'repeat sync must preserve pinned placements')
 const newForm=await readLearnerSurvey(db,actors[0].id,newCourse.id)
 assert.ok(newForm?.showBefore)
 assert.equal(newForm.allowSkip,false)
 assert.deepEqual(newForm.beforeQuestions,defaultQuestions)
 assert.deepEqual(newForm.afterQuestions,defaultQuestions,'empty closing definition inherits opening')
 assert.equal((await readableLessonCourses(db,actors[0].id)).includes(newCourse.id),false)
 assert.equal(await submitSurvey(db,actors[1],newCourse.id,'before',{skip:false,answers:[3],version:newForm.versions.before}),'forbidden','unenrolled actor remains forbidden')
 assert.equal(await submitSurvey(db,actors[0],newCourse.id,'before',{skip:true,answers:null,version:null}),'forbidden')
 assert.equal(await submitSurvey(db,actors[0],newCourse.id,'before',{skip:false,answers:[3],version:'stale'}),'stale')
 assert.equal(await submitSurvey(db,actors[0],newCourse.id,'before',{skip:false,answers:[3],version:newForm.versions.before}),'ok')
 assert.equal((await readableLessonCourses(db,actors[0].id)).includes(newCourse.id),true,'required opening submission resolves lesson gate')
 assert.equal((await readLearnerSurvey(db,actors[0].id,newCourse.id))?.beforeResolved,true)
 assert.equal(await submitSurvey(db,actors[0],newCourse.id,'before',{skip:false,answers:[5],version:newForm.versions.before}),'ok')
 assert.equal(await submitSurvey(db,actors[0],newCourse.id,'after',{skip:false,answers:[4],version:newForm.versions.after}),'ok')
 assert.equal((await db.query('SELECT count(*)::int AS n FROM survey_responses WHERE course_id=$1 AND legacy_course_stage AND assignment_id IS NOT NULL AND revision_id IS NOT NULL',[newCourse.id])).rows[0].n,2)
 assert.equal((await db.query('SELECT count(*)::int AS n FROM domain_events WHERE course_id=$1',[newCourse.id])).rows[0].n,2)
 assert.deepEqual(await placements(),provisioned)
 await assert.rejects(db.query('UPDATE courses SET survey_required=false WHERE id=$1',[newCourse.id]),/read-only/)
 // Omitted definitions also provision defaults, even for disabled surveys.
 const defaultCourse=await payload.create({collection:'courses',data:{title:'Post-cutover defaults fixture',format:'document',state:'draft'}})
 assert.deepEqual((await db.query('SELECT r.raw_questions FROM survey_assignments a JOIN survey_revisions r ON r.id=a.revision_id WHERE a.course_id=$1 ORDER BY a.stage',[defaultCourse.id])).rows.map(r=>r.raw_questions),[defaultQuestions,defaultQuestions])
 console.log('PASS post-cutover Admin course provisioning, defaults, authorized submissions, replay and required-survey lesson gate')
 const rows=(await db.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows
 const events=(await db.query('SELECT to_jsonb(e) AS row FROM domain_events e ORDER BY id')).rows
 await rollback(db)
 assert.deepEqual((await db.query('SELECT to_jsonb(r) AS row FROM survey_responses r ORDER BY id')).rows,rows)
 assert.deepEqual((await db.query('SELECT to_jsonb(e) AS row FROM domain_events e ORDER BY id')).rows,events)
 assert.deepEqual(await readLearnerSurvey(db,actors[0].id,course.id),beforeForms[0])
 assert.equal((await readLearnerSurvey(db,actors[0].id,newCourse.id))?.beforeResolved,true)
 assert.equal((await readableLessonCourses(db,actors[0].id)).includes(newCourse.id),true)
 assert.deepEqual(await placements(),provisioned)
 // Rollback keeps the replacement service and its required-reference protocol.
 assert.equal(await submitSurvey(db,actors[3],course.id,'after',{skip:false,answers:[4],version:form.versions.after}),'ok')
 assert.equal((await db.query("SELECT legacy_course_stage AND assignment_id IS NOT NULL AND revision_id IS NOT NULL AS mirrored FROM survey_responses WHERE user_id=$1 AND stage='after'",[actors[3].id])).rows[0].mirrored,true)
 // Keep real course + two lesson responses across process restarts and rollback.
 await cutover(db,{oldWritersRetired:true})
 const {rows:[base]}=await db.query("SELECT a.*,r.raw_questions FROM survey_assignments a JOIN survey_revisions r ON r.id=a.revision_id WHERE a.key=$1",[`legacy-course-${course.id}-before`])
 const lesson1=(await db.query('SELECT id FROM lessons WHERE course_id=$1 LIMIT 1',[course.id])).rows[0].id
 const lesson2=await payload.create({collection:'lessons',data:{course:course.id,title:'Restart fixture',position:2,state:'published',body}})
 for(const [i,lid] of [lesson1,lesson2.id].entries()) {
  const {rows:[a]}=await db.query("INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,lesson_id,stage) VALUES($1,$2,$3,'lesson',$4,$5,'before') RETURNING id",[`restart-lesson-${i}`,base.survey_id,base.revision_id,course.id,lid])
  await db.query("INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,assignment_id,revision_id) VALUES($1,$2,'before',$3,'[3]',$4,$5)",[actors[0].id,course.id,JSON.stringify(base.raw_questions),a.id,base.revision_id])
 }
 await rollback(db)
 const restartProof=await parity(db)
 await db.query("INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof) SELECT 'restart-fixture',checkpoint,epoch,$1 FROM survey_migration_state WHERE id=1",[JSON.stringify(restartProof)])
 // Model the previously installed Phase2 resolver before a process upgrade.
 // These are only this invocation's disposable fixture functions/triggers.
 await db.query('BEGIN')
 try {
  await db.query('DROP TRIGGER cms_survey_provision_course ON courses')
  const oldResolver=await readFile('tests/fixtures/cms-survey-pre-provisioning.sql','utf8')
  await db.query(oldResolver.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'))
  await db.query('COMMIT')
 } catch(error) {await db.query('ROLLBACK');throw error}
 console.log('PASS actual Payload schema, legacy UI shape/report/comparison/gating parity, concurrent authorized submits/cutover, test-user event exclusion, idempotent event keys and rollback')
} finally {await payload.destroy()}
