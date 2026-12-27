#!/usr/bin/env node
import {Pool} from 'pg'
import {parity,dryRun} from './phase2.mjs'

// No Payload bootstrap or mutating migration entry points in this process.
// Output is a fixed aggregate shape; errors never include URLs, SQL or row data.
export async function verifyReadOnly(pool, {manifest=false}={}) {
  const db=await pool.connect()
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await db.query("SET LOCAL lock_timeout='3s'")
    await db.query("SET LOCAL statement_timeout='30s'")
    await db.query("SET LOCAL idle_in_transaction_session_timeout='35s'")
    const {rows:[state]}=await db.query('SELECT mode,epoch,rollback_allowed FROM survey_migration_state WHERE id=1')
    if(!state || !['legacy','independent'].includes(state.mode) || state.epoch<0 || (state.mode==='independent' && state.epoch<1)) throw new Error('state')
    const triggers=['survey_revisions_immutable','survey_evidence_immutable','survey_audit_immutable','surveys_retain','survey_assignments_retain','survey_assignment_guard','survey_identity_guard','cms_survey_revision_validate','survey_response_guard','cms_survey_record_response','cms_survey_course_fence','cms_survey_course_readonly','surveys_no_truncate','survey_revisions_no_truncate','survey_assignments_no_truncate','survey_responses_no_truncate','survey_migration_evidence_no_truncate','survey_migration_audit_no_truncate']
    const {rows:[catalog]}=await db.query(`SELECT
      (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND NOT t.tgisinternal AND t.tgname=ANY($1::text[]) AND t.tgenabled='O') AS triggers,
      (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND (c.relname=ANY($2::text[]) OR (i.indrelid='survey_responses'::regclass AND pg_get_indexdef(i.indexrelid) LIKE '%(user_id, assignment_id)%')) AND i.indisvalid AND i.indisunique) AS indexes,
      (SELECT count(*)::int FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=ANY($3::text[]) AND k.contype='f' AND (k.confdeltype<>'r' OR NOT k.convalidated)) AS unsafe_references,
      (SELECT count(*)::int FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname='survey_assignments' AND k.contype='c' AND k.convalidated) AS assignment_checks,
      (SELECT count(*)::int FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=ANY($3::text[]) AND k.contype='f' AND k.convalidated) AS references`,
      [triggers,['survey_response_user_assignment','survey_assignment_course_stage','survey_assignment_lesson_stage','user_course_stage_idx'],['surveys','survey_revisions','survey_assignments','survey_responses','survey_migration_evidence']])
    const {rows:[index]}=await db.query("SELECT pg_get_expr(i.indpred,i.indrelid) AS predicate FROM pg_index i WHERE i.indexrelid='user_course_stage_idx'::regclass")
    const {rows:[columns]}=await db.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='survey_responses' AND column_name=ANY($1::text[]) AND is_nullable='NO'",[['assignment_id','revision_id','definition_hash','status','context_snapshot']])
    const {rows:[required]}=await db.query(`WITH expected(tbl,cols,target) AS (VALUES
      ('surveys','current_revision_id, id','survey_revisions'),
      ('survey_revisions','survey_id','surveys'),
      ('survey_assignments','revision_id, survey_id','survey_revisions'),
      ('survey_assignments','survey_id','surveys'),
      ('survey_assignments','course_id','courses'),
      ('survey_assignments','lesson_id','lessons'),
      ('survey_responses','assignment_id','survey_assignments'),
      ('survey_responses','revision_id','survey_revisions'),
      ('survey_responses','user_id','users'),
      ('survey_responses','course_id','courses'),
      ('survey_migration_evidence','response_id','survey_responses'))
      SELECT count(*)::int AS missing FROM expected e WHERE NOT EXISTS (
        SELECT 1 FROM pg_constraint k WHERE k.conrelid=to_regclass(e.tbl) AND k.confrelid=to_regclass(e.target)
        AND k.contype='f' AND k.convalidated AND k.confdeltype='r'
        AND pg_get_constraintdef(k.oid) LIKE 'FOREIGN KEY (' || e.cols || ')%')`)
    const {rows:guards}=await db.query(`SELECT c.relname,pg_get_indexdef(i.indexrelid) AS definition,pg_get_expr(i.indpred,i.indrelid) AS predicate
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      WHERE i.indisvalid AND i.indisunique AND i.indrelid=ANY(ARRAY['survey_responses'::regclass,'survey_assignments'::regclass])`)
    const genericIndex=guards.some(g=>g.definition.includes('(user_id, assignment_id)') && g.predicate===null)
    const courseIndex=guards.some(g=>g.relname==='survey_assignment_course_stage' && g.definition.includes('(course_id, stage)') && /target_type/.test(g.predicate ?? '') && /course/.test(g.predicate ?? '') && /archived_at IS NULL/.test(g.predicate ?? '') && /before/.test(g.predicate ?? '') && /after/.test(g.predicate ?? ''))
    const lessonIndex=guards.some(g=>g.relname==='survey_assignment_lesson_stage' && g.definition.includes('(lesson_id, stage)') && /target_type/.test(g.predicate ?? '') && /lesson/.test(g.predicate ?? '') && /archived_at IS NULL/.test(g.predicate ?? '') && /before/.test(g.predicate ?? '') && /after/.test(g.predicate ?? ''))
    const legacyIndex=guards.some(g=>g.relname==='user_course_stage_idx' && g.definition.includes('(user_id, course_id, stage)'))
    const proof=await parity(db)
    const healthy=genericIndex && courseIndex && lessonIndex && legacyIndex && catalog.triggers===triggers.length && catalog.indexes>=4 && catalog.unsafe_references===0 && required.missing===0 && catalog.assignment_checks>=4 && proof.changed===0 && proof.unmatched===0 && proof.responses===proof.evidence && (state.epoch===0 || (columns.n===5 && /legacy_course_stage IS TRUE/.test(index?.predicate ?? '') && /course_id IS NOT NULL/.test(index?.predicate ?? '') && /before/.test(index?.predicate ?? '') && /after/.test(index?.predicate ?? '')))
    let summary
    if(manifest) {
      // dryRun owns a transaction; adapt it onto this existing snapshot so all
      // reads share the same bounded READ ONLY transaction and timeouts.
      const borrowed={connect:async()=>({query:async(text,values)=>/^(BEGIN|COMMIT|ROLLBACK)/.test(text)?{rows:[]}:db.query(text,values),release(){}})}
      summary=await dryRun(borrowed,{batchSize:100})
    }
    await db.query('COMMIT')
    return {ok:healthy,state,catalog:{...catalog,missing_references:required.missing},parity:proof,...(summary?{manifest:summary}:{})}
  } catch(error) {await db.query('ROLLBACK').catch(()=>{});throw error} finally {db.release()}
}

if(process.argv[1] && import.meta.url===new URL(`file://${process.argv[1]}`).href) {
  let pool
  const deadline=setTimeout(()=>{console.error('Survey parity verification exceeded its time budget.');process.exit(1)},120000)
  deadline.unref()
  try {
    if(process.argv.slice(2).some(value=>value!=='--manifest')) throw new Error('arguments')
    const url=new URL(process.env.DATABASE_URL || '')
    if(!['postgres:','postgresql:'].includes(url.protocol)) throw new Error('database')
    // Render's internal DNS name is used from the existing service shell. No
    // public hostname or externally allowlisted connection is accepted.
    const disposable=process.env.CMS_PARITY_DISPOSABLE==='true' && url.hostname==='127.0.0.1' && url.port==='55473' && /^\/cms_phase2/.test(url.pathname)
    const internal=/^dpg-[a-z0-9-]+$/.test(url.hostname) && process.env.RENDER==='true'
    if(!disposable && !internal) throw new Error('internal database required')
    pool=new Pool({connectionString:url.href,max:1,connectionTimeoutMillis:5000,query_timeout:35000,application_name:'cms-survey-readonly-parity'})
    const result=await verifyReadOnly(pool,{manifest:process.argv.includes('--manifest')})
    console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1
  } catch {console.error('Survey parity verification failed (configuration, catalog or parity).');process.exitCode=1} finally {clearTimeout(deadline);if(pool)await pool.end()}
}
