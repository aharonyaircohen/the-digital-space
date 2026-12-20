// Owned empty loopback DB only. Never run this fixture against staging.
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {getPayload} from 'payload'
import config from '../payload.config'
import {defaultQuestions} from '../surveys/domain'
import {backfill, cutover} from '../surveys/phase2.mjs'

const database = new URL(process.env.DATABASE_URL || '')
const origin = new URL(process.env.CMS_PHASE3_QA_ORIGIN || '')
assert(process.env.APP_ENV === 'local' && process.env.EMAIL_SENDING_ENABLED === 'false')
assert(database.hostname === '127.0.0.1' && database.pathname === '/cms_phase3_visual_fixture')
assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.href === origin.origin + '/')
assert(process.env.CMS_PHASE3_QA_MANIFEST && process.env.CMS_PHASE3_QA_DIST)
const actions = JSON.parse(readFileSync(path.join(process.env.CMS_PHASE3_QA_DIST, 'server/server-reference-manifest.json'), 'utf8')).node
const action = Object.entries(actions).find(([, metadata]) => (metadata as {filename:string}).filename === 'app/(payload)/layout.tsx')
assert(action, 'build the isolated production acceptance server first')
const payload = await getPayload({config})
try {
  assert.equal((await payload.count({collection:'users'})).totalDocs, 0, 'empty owned fixture required')
  const password = 'owned-phase3-browser-fixture-password-123!'
  const admin = await payload.create({collection:'users', data:{email:'phase3-visual-admin@example.test', password, name:'Fixture', role:'admin', disabled:false, testUser:true}})
  const learner = await payload.create({collection:'users', data:{email:'phase3-visual-learner@example.test', password, name:'Fixture', role:'learner', disabled:false, testUser:true}})
  const survey = await payload.create({collection:'surveys', user:admin, overrideAccess:false, data:{slug:'phase3-qa', title:'Fixture', _status:'published'}})
  const draft = await payload.create({collection:'survey-revisions', user:admin, overrideAccess:false, data:{survey:survey.id, status:'draft', questions:defaultQuestions, rawQuestions:defaultQuestions, revision:1, envelopeProvenance:'fixture', schemaHash:'overwritten'}})
  const revision = await payload.update({collection:'survey-revisions', id:draft.id, user:admin, overrideAccess:false, data:{status:'published'}})
  const body = {root:{type:'root', version:1, direction:'rtl' as const, format:'' as const, indent:0, children:[{type:'paragraph', version:1, direction:'rtl', format:'', indent:0, children:[{type:'text', version:1, text:'Fixture', format:0, detail:0, mode:'normal', style:''}]}]}}
  const pairs = []
  for (let index = 0; index < 2; index++) {
    const course = await payload.create({collection:'courses', data:{title:'Fixture', format:'document', state:'draft', surveyEnabled:false}})
    const lesson = await payload.create({collection:'lessons', data:{course:course.id, title:'Fixture', position:1, state:'published', body}})
    await payload.update({collection:'courses', id:course.id, data:{state:'published'}})
    pairs.push({course, lesson})
  }
  const [{course, lesson}, control] = pairs
  // Native controls differ only in assignment presence, not native metadata text.
  for (const table of ['courses', 'lessons']) await payload.db.pool.query(
    `UPDATE ${table} SET created_at=source.created_at,updated_at=source.updated_at FROM ${table} source WHERE ${table}.id=$1 AND source.id=$2`,
    [table === 'courses' ? control.course.id : control.lesson.id, table === 'courses' ? course.id : lesson.id],
  )
  await payload.create({collection:'enrollments', data:{user:learner.id, course:course.id}})
  while (!(await backfill(payload.db.pool)).done) { /* bounded by the two owned courses */ }
  await cutover(payload.db.pool, {oldWritersRetired:true})
  for (const targetType of ['standalone', 'lesson', 'course'] as const) await payload.create({collection:'survey-assignments', user:admin, overrideAccess:false, data:{
    key:'phase3-qa-'+targetType, survey:survey.id, revision:revision.id, targetType, stage:'custom', enabled:true, required:true,
    ...(targetType === 'standalone' ? {standaloneSlug:'phase3-qa', audience:'authenticated'} : {course:course.id, audience:'enrolled', ...(targetType === 'lesson' ? {lesson:lesson.id} : {})}),
  }})
  // Payload table-state upserts native preferences. Preseed its exact defaults so
  // rendering the two joins performs reads only (upsertPreferences skips equal values).
  for (const parent of ['courses', 'lessons']) {
    const result = await payload.db.pool.query("INSERT INTO payload_preferences(key,value) VALUES($1,'{\"limit\":10}') RETURNING id", [`${parent}-surveyAssignments`])
    await payload.db.pool.query("INSERT INTO payload_preferences_rels(parent_id,path,users_id) VALUES($1,'user',$2)", [result.rows[0].id, admin.id])
  }
  // Schema-push fixtures do not run the existing OAuth raw-table migration;
  // the unchanged native course overview needs its empty session table.
  await payload.db.pool.query(`CREATE TABLE IF NOT EXISTS google_learner_sessions (
    session_hash varchar(64) PRIMARY KEY,user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_generation varchar(64) NOT NULL,idle_until timestamptz NOT NULL,expires_at timestamptz NOT NULL)`)
  const adminSession = await payload.login({collection:'users', data:{email:admin.email, password}})
  const learnerSession = await payload.login({collection:'users', data:{email:learner.email, password}})
  writeFileSync(process.env.CMS_PHASE3_QA_MANIFEST, JSON.stringify({origin:origin.origin, adminId:admin.id, learnerId:learner.id,
    courseId:course.id, lessonId:lesson.id, surveyId:survey.id, revisionId:revision.id, controlCourseId:control.course.id, controlLessonId:control.lesson.id,
    tableStateActionId:action[0], adminToken:adminSession.token, learnerToken:learnerSession.token}), {mode:0o600})
  console.log('PASS owned Phase3 browser fixtures and unchanged native form controls prepared')
} finally {await payload.destroy()}
