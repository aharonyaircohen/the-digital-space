import {verifySurveyHttpSupport} from './cms-survey-verification.integration.ts'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {getPayload, type PayloadRequest} from 'payload'
import {parse} from 'csv-parse/sync'
import {phase3Endpoints} from '../surveys/phase3-endpoints.ts'
import config from '../payload.config.ts'
import {defaultQuestions} from '../surveys/domain.ts'
import {backfill,cutover,rollback,parity} from '../surveys/phase2.mjs'
import {readPlacement,submitPlacement} from '../surveys/runtime.ts'
import {readLearnerSurvey,submitSurvey} from '../surveys/postgres.ts'
import {forkRevision} from '../surveys/fork.ts'
import {reportPage,exportResponses} from '../surveys/report.ts'

const url=new URL(process.env.DATABASE_URL || '')
if(url.hostname!=='127.0.0.1'||url.port!=='55473'||url.pathname!=='/cms_phase2_phase3'||process.env.EMAIL_SENDING_ENABLED!=='false')throw new Error('Disposable Phase3 only')
const payload=await getPayload({config}), db=payload.db.pool
try {
 const admin=await payload.create({collection:'users',data:{email:'phase3-admin@example.test',password:'Disposable phase3 fixture 123!',name:'Fixture',role:'admin',disabled:false,testUser:true}})
 const user=await payload.create({collection:'users',data:{email:'phase3-learner@example.test',password:'Disposable phase3 fixture 123!',name:'Fixture',role:'learner',disabled:false,testUser:false}})
 const other=await payload.create({collection:'users',data:{email:'phase3-other@example.test',password:'Disposable phase3 fixture 123!',name:'Fixture',role:'learner',disabled:false,testUser:false}})
 const survey=await payload.create({collection:'surveys',user:admin,overrideAccess:false,data:{slug:'phase3-fixture',title:'Fixture',_status:'published'}})
 assert.equal(survey.legacyIdentity,null)
 const call = async (path: string, actor: typeof user | typeof admin, json?: unknown, query='') => {
   const request=new Request(`http://localhost/admin/api${path}${query}`, json === undefined ? {} : {method:'POST',headers:{origin:payload.config.serverURL || 'http://localhost','content-type':'application/json'},body:JSON.stringify(json)})
   return phase3Endpoints.find(endpoint=>endpoint.path===path)!.handler(Object.assign(request,{payload,user:actor}) as PayloadRequest)
 }
 for(const path of ['/survey-placement-submit','/survey-revision-fork'])for(const json of [null,[],42,'text',true]) {
   await assert.rejects(call(path,path.includes('fork')?admin:user,json),{status:400})
 }
 await assert.rejects(call('/survey-responses-report',admin,undefined,'?from=2026-12-20&to=2026-12-19'),{status:400})
 const revision=await payload.create({collection:'survey-revisions',user:admin,overrideAccess:false,data:{survey:survey.id,status:'draft',questions:defaultQuestions,rawQuestions:defaultQuestions,revision:1,envelopeProvenance:'fixture',schemaHash:'overwritten'}})
 assert.notEqual(revision.schemaHash,'overwritten')
 assert.equal(revision.envelopeProvenance,'authored')
 assert.ok((revision.questions as {questionId:string}[])[0].questionId)
 const published=await payload.update({collection:'survey-revisions',id:revision.id,user:admin,overrideAccess:false,data:{status:'published'}})
 assert.equal((await payload.findByID({collection:'surveys',id:survey.id,depth:0})).currentRevision,published.id)
 assert.equal((await payload.findByID({collection:'surveys',id:survey.id,depth:0,draft:true})).currentRevision,published.id,'draft editor projects authoritative publication pointer')
 await assert.rejects(payload.update({collection:'survey-revisions',id:revision.id,user:admin,overrideAccess:false,data:{title:'Forbidden edit'}}))
 await assert.rejects(payload.find({collection:'survey-revisions',user,overrideAccess:false}))
 const assignment=await payload.create({collection:'survey-assignments',user:admin,overrideAccess:false,data:{key:'phase3-standalone',survey:survey.id,revision:published.id,targetType:'standalone',stage:'custom',standaloneSlug:'phase3-fixture',audience:'authenticated',enabled:true,required:false}})
 assert.equal(await readPlacement(db,user.id,{assignment:assignment.id}),null,'before cutover fails closed')
 while(!(await backfill(db)).done){}
 await cutover(db,{oldWritersRetired:true})
 await payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{archiveReason:'PRIVATE ADMIN SENTINEL',archivedBy:other.id,legacySource:{forged:true}}})
 const safeAssignment=await payload.findByID({collection:'survey-assignments',id:assignment.id,depth:0})
 assert.equal(safeAssignment.archivedBy,null)
 assert.equal(safeAssignment.legacySource,null)
 await payload.update({collection:'surveys',id:survey.id,user:admin,overrideAccess:false,data:{_status:'draft'}})
 await assert.rejects(call('/survey-placement',user,undefined,`?assignment=${assignment.id}`),{status:403})
 await payload.update({collection:'surveys',id:survey.id,user:admin,overrideAccess:false,data:{_status:'published'}})
 const safeResponse=await call('/survey-placement',user,undefined,`?assignment=${assignment.id}`)
 const safe=await safeResponse.json()
 assert.equal(JSON.stringify(safe).includes('PRIVATE ADMIN SENTINEL'),false)
 assert.deepEqual(Object.keys(safe.placement).sort(),['id','revision_id','schema_hash','course_id','lesson_id','target_type','stage','required','raw_questions','title','intro','thanks','submit_label','preview','token'].sort())
 await payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{archivedAt:new Date().toISOString(),archivedBy:other.id}})
 assert.equal((await payload.findByID({collection:'survey-assignments',id:assignment.id,depth:0})).archivedBy,admin.id)
 await assert.rejects(call('/survey-placement',user,undefined,`?assignment=${assignment.id}`),{status:403})
 await payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{archivedAt:null}})
 const form=await readPlacement(db,user.id,{standaloneSlug:'phase3-fixture'})
 assert.ok(form)
 assert.equal(await submitPlacement(db,user.id,assignment.id,{skip:true,answers:null,version:'stale'}),'stale')
 const parallelDrafts=await Promise.all([forkRevision(db,admin.id,published.id),forkRevision(db,admin.id,published.id)])
 assert.notEqual(parallelDrafts[0],parallelDrafts[1])
 await Promise.all(parallelDrafts.map(id=>payload.update({collection:'survey-revisions',id:id!,user:admin,overrideAccess:false,data:{status:'published'}})))
 const numbers=(await db.query('SELECT revision FROM survey_revisions WHERE survey_id=$1',[survey.id])).rows.map(row=>row.revision)
 assert.equal(new Set(numbers).size,numbers.length)
 const draft=await forkRevision(db,admin.id,published.id)
 assert.ok(draft)
 await payload.update({collection:'survey-revisions',id:draft,user:admin,overrideAccess:false,data:{status:'published',title:'Fork'}})
 await payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{revision:draft}})
 assert.equal(await submitPlacement(db,user.id,assignment.id,{skip:false,answers:[3],version:form.placement.token}),'stale')
 const authorAudit=(await db.query("SELECT proof FROM survey_migration_audit WHERE proof->>'collection'='survey-assignments' AND proof->>'id'=$1 ORDER BY id DESC LIMIT 1",[String(assignment.id)])).rows[0].proof
 assert.equal(authorAudit.actor,admin.id);assert.equal(authorAudit.oldRevision,published.id);assert.equal(authorAudit.newRevision,draft)
 assert.ok(authorAudit.oldHash);assert.ok(authorAudit.newHash);assert.match(authorAudit.operationId,/^[0-9a-f-]{36}$/)
 await payload.update({collection:'surveys',id:survey.id,user:admin,overrideAccess:false,data:{currentRevision:published.id,legacyIdentity:'forged'}})
 assert.equal((await payload.findByID({collection:'surveys',id:survey.id,depth:0})).currentRevision,draft)
 const wrongSurvey=await payload.create({collection:'surveys',user:admin,overrideAccess:false,data:{slug:'wrong-survey',title:'Fixture'}})
 await assert.rejects(payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{survey:wrongSurvey.id}}))
 const fresh=await readPlacement(db,user.id,{assignment:assignment.id});assert.ok(fresh)
 assert.deepEqual(await Promise.all(Array.from({length:3},()=>submitPlacement(db,user.id,assignment.id,{skip:false,answers:[3],version:fresh.placement.token}))),['ok','ok','ok'])
 const response=(await readPlacement(db,user.id,{assignment:assignment.id}))!.response
 assert.ok(response)
 for(const data of [{stage:'before'},{standaloneSlug:'moved'},{targetType:'course',course:1,standaloneSlug:null},{survey:wrongSurvey.id}]) {
   await assert.rejects(payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data}))
 }
 assert.equal((await parity(db)).unmatched,0,'Placement identity cannot move after immutable response evidence')
 assert.equal((await readPlacement(db,other.id,{assignment:assignment.id}))!.response,null)
 assert.equal(await submitPlacement(db,user.id,assignment.id,{skip:false,answers:[5],version:'old replay'}),'ok')
 assert.deepEqual((await readPlacement(db,user.id,{assignment:assignment.id}))!.response,response)
 assert.equal((await db.query('SELECT count(*)::int AS n FROM domain_events WHERE user_id=$1',[user.id])).rows[0].n,0)
 const course=await payload.create({collection:'courses',data:{title:'Phase3 lesson fixture',format:'document',state:'draft',surveyEnabled:false}})
 const body={root:{type:'root',version:1,children:[{type:'paragraph',version:1,children:[{type:'text',version:1,text:'Fixture'}]}],direction:null,format:'' as const,indent:0}}
 const lesson=await payload.create({collection:'lessons',data:{course:course.id,title:'Fixture',position:1,state:'published',body}})
 await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
 const wrongCourse=await payload.create({collection:'courses',data:{title:'Wrong course',format:'document',state:'draft',surveyEnabled:false}})
 await assert.rejects(payload.create({collection:'survey-assignments',user:admin,overrideAccess:false,data:{key:'wrong-course',survey:survey.id,revision:draft,targetType:'lesson',course:wrongCourse.id,lesson:lesson.id,stage:'custom',audience:'enrolled',enabled:true,required:true}}))
 const lessonAssignment=await payload.create({collection:'survey-assignments',user:admin,overrideAccess:false,data:{key:'phase3-lesson',survey:survey.id,revision:draft,targetType:'lesson',course:course.id,lesson:lesson.id,stage:'before',audience:'enrolled',enabled:true,required:true}})
 assert.equal(await readPlacement(db,user.id,{assignment:lessonAssignment.id}),null)
 await payload.create({collection:'enrollments',data:{user:user.id,course:course.id}})
 const lessonForm=await readPlacement(db,user.id,{assignment:lessonAssignment.id});assert.ok(lessonForm)
 assert.equal(await submitPlacement(db,user.id,lessonAssignment.id,{skip:false,answers:[4],version:lessonForm.placement.token}),'ok')

 // Scope is re-evaluated from DB enrollment/capability rather than user claims.
 await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2',[user.id,course.id])
 assert.equal(await readPlacement(db,user.id,{assignment:lessonAssignment.id}),null)
 await db.query('UPDATE enrollments SET revoked_at=NULL WHERE user_id=$1 AND course_id=$2',[user.id,course.id])
 await payload.create({collection:'enrollments',data:{user:other.id,course:course.id}})
 await db.query("UPDATE courses SET state='draft' WHERE id=$1",[course.id])
 assert.equal(await readPlacement(db,other.id,{assignment:lessonAssignment.id}),null)
 await db.query('UPDATE users SET can_preview_drafts=true WHERE id=$1',[other.id])
 const previewForm=await readPlacement(db,other.id,{assignment:lessonAssignment.id});assert.ok(previewForm?.placement.preview)
 assert.equal(await submitPlacement(db,other.id,lessonAssignment.id,{skip:false,answers:[2],version:previewForm.placement.token}),'ok')
 assert.equal((await reportPage(db,admin.id,{assignment:lessonAssignment.id})).rows.length,1)
 assert.equal((await reportPage(db,admin.id,{assignment:lessonAssignment.id,preview:true})).rows.length,1)
 await db.query("UPDATE courses SET state='published' WHERE id=$1",[course.id])
 await payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{opensAt:'2099-01-01T00:00:00Z'}})
 assert.equal(await readPlacement(db,user.id,{assignment:assignment.id}),null)
 await payload.update({collection:'survey-assignments',id:assignment.id,user:admin,overrideAccess:false,data:{opensAt:null}})
 await payload.update({collection:'lessons',id:lesson.id,data:{publishAt:'2099-01-01T00:00:00Z'}})
 assert.equal(await readPlacement(db,user.id,{assignment:lessonAssignment.id}),null)
 await assert.rejects(reportPage(db,other.id,{}))
 assert.equal((await reportPage(db,admin.id,{assignment:assignment.id})).rows.length,1)
 const csv=await new Response(await exportResponses(db,admin.id,{})).text()
 assert.match(csv,/questionId/);assert.match(csv,/phase3|legacy|Fixture/)

 // SQL rollback guard remains enforced through the actual Admin transaction.
 const legacy=(await db.query('SELECT id FROM survey_assignments WHERE legacy_source IS NOT NULL LIMIT 1')).rows[0]
 await assert.rejects(payload.update({collection:'survey-assignments',id:legacy.id,user:admin,overrideAccess:false,data:{required:false}}))
 // A submission racing rebind either commits the old pinned revision or reports
 // stale. No outcome may attach answers to a different definition.
 const raceAssignment=await payload.create({collection:'survey-assignments',user:admin,overrideAccess:false,data:{key:'phase3-race',survey:survey.id,revision:published.id,targetType:'standalone',stage:'custom',standaloneSlug:'phase3-race',audience:'authenticated',enabled:true,required:false}})
 const raceForm=(await readPlacement(db,other.id,{assignment:raceAssignment.id}))!
 const [outcome]=await Promise.all([
   submitPlacement(db,other.id,raceAssignment.id,{skip:true,answers:null,version:raceForm.placement.token}),
   payload.update({collection:'survey-assignments',id:raceAssignment.id,user:admin,overrideAccess:false,data:{revision:draft}}),
 ])
 assert.ok(['ok','stale'].includes(outcome))
 const raced=(await readPlacement(db,other.id,{assignment:raceAssignment.id}))!.response
 if(outcome==='ok')assert.equal(raced!.revision_id,published.id)
 else assert.equal(raced,null)
 await db.query('UPDATE users SET disabled=true WHERE id=$1',[other.id])
 assert.equal(await readPlacement(db,other.id,{assignment:assignment.id}),null)
 assert.equal(await submitPlacement(db,other.id,assignment.id,{skip:false,answers:[3],version:fresh.placement.token}),'forbidden')
 await db.query('UPDATE users SET disabled=false WHERE id=$1',[other.id])
 await db.query('UPDATE users SET disabled=true WHERE id=$1',[admin.id])
 await assert.rejects(call('/survey-revision-fork',admin,{revision:published.id}),{status:403})
 await assert.rejects(call('/survey-responses-report',admin),{status:403})
 await assert.rejects(reportPage(db,admin.id,{}))
 await db.query('UPDATE users SET disabled=false WHERE id=$1',[admin.id])
 await db.query('UPDATE users SET test_user=true WHERE id=$1',[user.id])
 assert.equal((await reportPage(db,admin.id,{assignment:assignment.id,preview:false})).rows.length,0)
 await db.query('UPDATE users SET test_user=false WHERE id=$1',[user.id])
 const cancelled=await exportResponses(db,admin.id,{assignment:assignment.id})
 await cancelled.cancel()
 assert.ok((await db.query("SELECT 1 FROM survey_migration_audit WHERE operation='response-export' AND proof->>'state'='cancelled'")).rowCount)
 // More than one full report page; validate keyset continuation and RFC4180
 // streaming without retaining an unbounded result set in the export service.
 for(let batch=0;batch<3;batch++) {
   await db.query(`INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,standalone_slug,stage,audience,enabled)
     SELECT 'page-' || n,$1,$2,'standalone','page-' || n,'custom','authenticated',true FROM generate_series($3::int,$4::int) n`,[survey.id,draft,batch*70+1,(batch+1)*70])
 }
 await db.query(`INSERT INTO survey_responses(user_id,assignment_id,revision_id,definition_hash,stage,questions,answers,preview,legacy_course_stage)
   SELECT $1,a.id,a.revision_id,r.schema_hash,a.stage::enum_survey_responses_stage,r.raw_questions,'[3]'::jsonb,false,false
   FROM survey_assignments a JOIN survey_revisions r ON r.id=a.revision_id WHERE a.key LIKE 'page-%'`,[user.id])
 const firstPage=await reportPage(db,admin.id,{survey:survey.id})
 assert.equal(firstPage.rows.length,200);assert.ok(firstPage.next)
 const secondPage=await reportPage(db,admin.id,{survey:survey.id},firstPage.next)
 assert.ok(secondPage.rows.length>=12)
 assert.equal(firstPage.total,firstPage.rows.length+secondPage.rows.length,'filtered count covers every page')
 await db.query('UPDATE users SET name=$1 WHERE id=$2',['\u0001=FORMULA',user.id])
 const pagedCsv=Buffer.from(await new Response(await exportResponses(db,admin.id,{survey:survey.id})).arrayBuffer()).toString('utf8')
 assert.equal(pagedCsv.split('responseId').length,2,'one header across stream pages')
 assert.equal(pagedCsv.split('\uFEFF').length,2,'one BOM across stream pages')

 const csvRecords=parse(pagedCsv,{bom:true,columns:true}) as Record<string,string>[]
 assert.equal(csvRecords.length,firstPage.rows.length+secondPage.rows.length)
 assert.ok(csvRecords.some((row: Record<string,string>)=>row.name === "'\u0001=FORMULA"))
 const exportProof=(await db.query("SELECT proof FROM survey_migration_audit WHERE operation='response-export' AND proof->>'state'='completed' ORDER BY id DESC LIMIT 1")).rows[0].proof
 assert.equal(exportProof.count,csvRecords.length)
 const requiredColumns=(await db.query("SELECT attname,attnotnull FROM pg_attribute WHERE attrelid='survey_revisions'::regclass AND attname IN ('revision','raw_questions','envelope_provenance','schema_hash')")).rows
 assert.equal(requiredColumns.length,4);assert.ok(requiredColumns.every(column=>column.attnotnull))
 const gatedCourse=await payload.create({collection:'courses',data:{title:'Phase3 required gate fixture',format:'document',state:'draft',surveyEnabled:true,surveyRequired:true,surveyQuestions:defaultQuestions}})
 const gatedLesson=await payload.create({collection:'lessons',data:{course:gatedCourse.id,title:'Fixture',position:1,state:'published',body}})
 await payload.update({collection:'courses',id:gatedCourse.id,data:{state:'published'}})
 await payload.create({collection:'enrollments',data:{user:other.id,course:gatedCourse.id}})
 const gatedAssignment=await payload.create({collection:'survey-assignments',user:admin,overrideAccess:false,data:{key:'phase3-gated-lesson',survey:survey.id,revision:draft,targetType:'lesson',course:gatedCourse.id,lesson:gatedLesson.id,stage:'before',audience:'enrolled',enabled:true,required:true}})
 assert.equal(await readPlacement(db,other.id,{assignment:gatedAssignment.id}),null,'generic lesson endpoint cannot bypass legacy course opening gate')
 const gateForm=(await readLearnerSurvey(db,other.id,gatedCourse.id))!
 assert.equal(await submitSurvey(db,{id:other.id,role:'learner'},gatedCourse.id,'before',{skip:false,answers:[3],version:gateForm.versions.before}),'ok')
 assert.ok(await readPlacement(db,other.id,{assignment:gatedAssignment.id}))
 assert.equal((await parity(db)).unmatched,0)
 const cli=(args:string[],extra:Record<string,string>={})=>spawnSync(process.execPath,['surveys/parity-readonly.mjs',...args],{env:{...process.env,CMS_PARITY_DISPOSABLE:'true',...extra},encoding:'utf8',timeout:45000})
 const good=cli(['--manifest']);assert.equal(good.status,0,good.stdout+good.stderr);assert.equal(JSON.parse(good.stdout).ok,true)
 assert.equal(cli(['cutover']).status,1)
 assert.equal(cli([],{DATABASE_URL:'postgres://invalid:invalid@external.invalid/example'}).status,1)
 await verifySurveyHttpSupport(payload,admin.id,user.id)
 await db.query('ALTER TABLE survey_assignments DISABLE TRIGGER survey_assignment_guard')
 assert.equal(cli([]).status,1)
 await db.query('ALTER TABLE survey_assignments ENABLE TRIGGER survey_assignment_guard')
 await rollback(db)
 assert.equal(await readPlacement(db,user.id,{assignment:assignment.id}),null)
 console.log('PASS Phase3 actual Payload draft/publish/fork/assignment authoring, immutable audit, standalone and lesson runtime, stale skip/rebind, concurrent replay, IDOR, report/export, read-only parity CLI success and failure exits, rollback fail closed')
} catch(error) {process.exitCode=1;throw error} finally {await payload.destroy()}
