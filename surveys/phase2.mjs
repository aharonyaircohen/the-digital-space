import { createHash } from 'node:crypto'

export const surveyFence = 'SELECT pg_advisory_xact_lock(724021,2)'
const additions = ['assignment_id', 'revision_id', 'definition_hash', 'submitted_at', 'status', 'context_snapshot', 'legacy_course_stage']
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}
export const manifestHash = value => createHash('sha256').update(canonical(value)).digest('hex')
async function transaction(pool, readOnly, work) {
  const db = await pool.connect()
  try {
    await db.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN')
    if (!readOnly) {
      await db.query("SET LOCAL lock_timeout='8s'")
      await db.query("SET LOCAL statement_timeout='30s'")
      await db.query(surveyFence)
    }
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally { db.release() }
}
function bounded(size) {
  if (!Number.isInteger(size) || size < 1 || size > 1000) throw new Error('Batch size must be 1..1000')
}
/** Read-only snapshot, keyset paging. Raw manifests are restricted PII, never logs. */
export async function dryRun(pool, { batchSize = 100, write = async () => {} } = {}) {
  bounded(batchSize)
  return transaction(pool, true, async db => {
    const {rows:[defaults]}=await db.query('SELECT default_questions,default_envelopes FROM survey_migration_state WHERE id=1')
    let cursor = 0, courses = 0, responses = 0
    const digest = createHash('sha256')
    while (true) {
      const {rows} = await db.query(`SELECT id, (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(c)) WHERE key LIKE 'survey_%') AS raw
        FROM courses c WHERE id>$1 ORDER BY id LIMIT $2`, [cursor, batchSize])
      if (!rows.length) break
      for (const row of rows) {
        const {rows: snapshots}=await db.query(`SELECT DISTINCT ON(r.stage) r.stage,r.questions FROM survey_responses r JOIN users u ON u.id=r.user_id
          WHERE r.course_id=$1 AND r.legacy_course_stage AND r.answers IS NOT NULL AND NOT r.preview AND NOT u.test_user ORDER BY r.stage,r.id`,[row.id])
        const embeddedBefore=row.raw.survey_questions ?? defaults.default_questions
        const inherited=row.raw.survey_questions_after==null || canonical(row.raw.survey_questions_after)==='[]'
        const embeddedAfter=inherited?embeddedBefore:row.raw.survey_questions_after
        const envelopes=Object.fromEntries(['before','after'].map(stage=>[stage,Object.fromEntries(['title','intro','thanks','submitLabel'].map(key=>{
          const column=key==='submitLabel'?'submit_label':key
          return [key,row.raw[`survey_${stage}_${column}`]?.trim() || defaults.default_envelopes[stage][key]]
        }))]))
        const resolved={embeddedBefore,embeddedAfter,beforeQuestions:snapshots.find(r=>r.stage==='before')?.questions??embeddedBefore,
          afterQuestions:snapshots.find(r=>r.stage==='after')?.questions??embeddedAfter,envelopes,
          enabled:row.raw.survey_enabled===true,closingEnabled:row.raw.survey_closing_enabled===true,required:row.raw.survey_required??true,opensAt:null}
        const record = {kind: 'course', ...row, resolved, hash: manifestHash(row.raw), afterInherits: row.raw.survey_questions_after == null || canonical(row.raw.survey_questions_after) === '[]', afterOpensAtRuntime: 'ignored'}
        digest.update(canonical(record) + '\n'); await write(record); courses++; cursor = row.id
      }
    }
    cursor = 0
    while (true) {
      const {rows} = await db.query('SELECT id,to_jsonb(r) AS raw FROM survey_responses r WHERE id>$1 ORDER BY id LIMIT $2', [cursor, batchSize])
      if (!rows.length) break
      for (const row of rows) {
        for (const key of additions) delete row.raw[key]
        const record = {kind: 'response', ...row, hash: manifestHash(row.raw)}
        digest.update(canonical(record) + '\n'); await write(record); responses++; cursor = row.id
      }
    }
    return {courses, responses, hash: digest.digest('hex')}
  })
}
async function backfillRows(db, batchSize) {
  const {rows} = await db.query('SELECT id,course_id,stage,questions FROM survey_responses WHERE assignment_id IS NULL ORDER BY id LIMIT $1 FOR UPDATE', [batchSize])
  for (const row of rows) {
    if (!row.course_id || !['before', 'after'].includes(row.stage)) throw new Error('Unresolvable legacy response')
    await db.query('SELECT cms_survey_sync_course($1)', [row.course_id])
    const {rows: [a]} = await db.query("SELECT id,survey_id FROM survey_assignments WHERE key='legacy-course-' || $1::text || '-' || $2", [row.course_id, row.stage])
    const {rows: [r]} = await db.query("SELECT cms_survey_revision($1,$2::jsonb,'{}'::jsonb,'unknown-historical-envelope') AS id", [a.survey_id, JSON.stringify(row.questions)])
    await db.query(`INSERT INTO survey_migration_evidence(response_id,original_row,original_hash)
      SELECT id,cms_survey_original(to_jsonb(r)),cms_survey_hash(cms_survey_original(to_jsonb(r))) FROM survey_responses r WHERE id=$1 ON CONFLICT DO NOTHING`, [row.id])
    await db.query(`UPDATE survey_responses SET assignment_id=$2,revision_id=$3,definition_hash=(SELECT schema_hash FROM survey_revisions WHERE id=$3),
      status=CASE WHEN answers IS NULL THEN 'skipped' ELSE 'submitted' END,
      submitted_at=CASE WHEN answers IS NULL THEN NULL ELSE created_at END,
      context_snapshot=jsonb_build_object('course',course_id,'stage',stage,'targetType','course','legacyCourseStage',true),legacy_course_stage=true WHERE id=$1`, [row.id, a.id, r.id])
  }
  return rows
}
async function audit(db, operation, proof) {
  await db.query('INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof) SELECT $1,checkpoint,epoch,$2::jsonb FROM survey_migration_state WHERE id=1', [operation, JSON.stringify(proof)])
}
export async function backfill(pool, {batchSize = 100} = {}) {
  bounded(batchSize)
  return transaction(pool, false, db => backfillInTransaction(db, {batchSize}))
}

/** Caller owns a transaction and surveyFence; composed operations roll back together. */
export async function backfillInTransaction(db, {batchSize = 100} = {}) {
  bounded(batchSize)
  const {rows: [state]} = await db.query('SELECT checkpoint FROM survey_migration_state WHERE id=1 FOR UPDATE')
  const {rows: courses} = await db.query(`SELECT c.id FROM courses c WHERE c.id>$1 OR NOT EXISTS(
    SELECT 1 FROM survey_assignments a WHERE a.key='legacy-course-' || c.id || '-before'
    AND a.legacy_source=(SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(c)) WHERE key LIKE 'survey_%')) ORDER BY c.id LIMIT $2`, [state.checkpoint, batchSize])
  for (const course of courses) await db.query('SELECT cms_survey_sync_course($1)', [course.id])
  const rows = await backfillRows(db, batchSize)
  if (courses.length) await db.query('UPDATE survey_migration_state SET checkpoint=GREATEST(checkpoint,$1) WHERE id=1', [courses.at(-1).id])
  const proof = {courses: courses.length, responses: rows.length, done: courses.length === 0 && rows.length === 0}
  if (!proof.done) await audit(db, 'backfill', proof)
  return proof
}
export async function parity(db) {
  const {rows: [proof]} = await db.query(`SELECT
    (SELECT count(*)::int FROM survey_responses) AS responses,
    (SELECT count(*)::int FROM survey_migration_evidence) AS evidence,
    (SELECT count(*)::int FROM survey_migration_evidence e JOIN survey_responses r ON r.id=e.response_id WHERE e.original_row IS DISTINCT FROM cms_survey_original(to_jsonb(r)) OR e.original_hash<>cms_survey_hash(cms_survey_original(to_jsonb(r)))) AS changed,
    (SELECT count(*)::int FROM survey_responses r LEFT JOIN survey_assignments a ON a.id=r.assignment_id LEFT JOIN survey_revisions v ON v.id=r.revision_id
      WHERE a.id IS NULL OR v.id IS NULL OR a.survey_id<>v.survey_id OR r.definition_hash IS DISTINCT FROM v.schema_hash
      OR r.questions IS DISTINCT FROM v.raw_questions OR v.status<>'published'
      OR r.course_id IS DISTINCT FROM a.course_id OR r.stage::text<>a.stage OR r.context_snapshot IS NULL
      OR r.context_snapshot->'course' IS DISTINCT FROM COALESCE(to_jsonb(r.course_id),'null'::jsonb)
      OR r.context_snapshot->>'stage' IS DISTINCT FROM r.stage::text
      OR r.context_snapshot->>'targetType' IS DISTINCT FROM a.target_type
      OR (r.legacy_course_stage AND (a.target_type<>'course' OR a.key<>'legacy-course-' || r.course_id || '-' || r.stage::text))
      OR NOT EXISTS(SELECT 1 FROM survey_migration_evidence e WHERE e.response_id=r.id)
      OR r.status IS DISTINCT FROM CASE WHEN r.answers IS NULL THEN 'skipped' ELSE 'submitted' END
      OR r.submitted_at IS DISTINCT FROM CASE WHEN r.answers IS NULL THEN NULL ELSE r.created_at END) AS unmatched`)
  return proof
}
export async function guardCutoverCatalog(db) {
  const {rows:[index]} = await db.query(`SELECT i.indisunique,i.indisvalid,i.indisready,
    i.indpred IS NULL AS unconditional, pg_get_expr(i.indpred,i.indrelid) AS predicate,
    pg_get_indexdef(i.indexrelid) AS definition, n.nspname, t.relname,
    i.indnkeyatts,i.indnatts,i.indexprs IS NULL AS plain
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_class t ON t.oid=i.indrelid AND t.relnamespace=n.oid WHERE c.oid=to_regclass('public.user_course_stage_idx')`)
  const expected = "((legacy_course_stage IS TRUE) AND (course_id IS NOT NULL) AND (stage = ANY (ARRAY['before'::text, 'after'::text])))"
  // stage is a Payload enum on upgraded databases; PostgreSQL renders its casts.
  const predicate = index?.predicate?.replaceAll('stage::text', 'stage').replace(/::enum_survey_responses_stage/g, '::text')
  if (!index || !index.indisunique || !index.indisvalid || !index.indisready || !index.plain
    || index.nspname !== 'public' || index.relname !== 'survey_responses' || index.indnkeyatts !== 3 || index.indnatts !== 3
    || !/^CREATE UNIQUE INDEX user_course_stage_idx ON public\.survey_responses USING btree \(user_id, course_id, stage\)( WHERE .*)?$/.test(index.definition)
    || (!index.unconditional && predicate !== expected)) throw new Error('Unexpected survey index catalog')
  const {rows:[guards]} = await db.query(`SELECT count(*)::int AS n FROM pg_trigger
    WHERE tgrelid=ANY(ARRAY['public.survey_responses'::regclass,'public.courses'::regclass,'public.survey_assignments'::regclass])
    AND tgname=ANY($1::text[]) AND tgenabled='O' AND NOT tgisinternal`,
    [['survey_response_guard','cms_survey_record_response','cms_survey_course_fence','cms_survey_course_readonly','survey_assignment_guard']])
  if (guards.n !== 5) throw new Error('Survey guards missing')
  return index
}

export async function cutover(pool, {batchSize = 1000, oldWritersRetired = false} = {}) {
  if (!oldWritersRetired) throw new Error('Retire all old app writers before cutover')
  return transaction(pool, false, db => cutoverInTransaction(db, {batchSize}))
}

/** Caller owns surveyFence and the complete atomic transaction. */
export async function cutoverInTransaction(db, {batchSize = 1000, authorization = null} = {}) {
  bounded(batchSize)

  await db.query('LOCK TABLE survey_responses IN ACCESS EXCLUSIVE MODE')
  // Every app submit acquires this fence before course/user locks; raw inserts
  // acquire it in the trigger. A bounded catch-up refuses an unbounded cutover.
  const {rows: [pending]} = await db.query('SELECT count(*)::int AS n FROM survey_responses WHERE assignment_id IS NULL')
  if (pending.n > batchSize) throw new Error('Run bounded backfill before cutover')
  const {rows: [courses]} = await db.query(`SELECT count(*)::int AS n FROM courses c WHERE NOT EXISTS(SELECT 1 FROM survey_assignments WHERE key='legacy-course-' || c.id || '-before'
    AND legacy_source=(SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(c)) WHERE key LIKE 'survey_%'))`)
  if (courses.n) throw new Error('Course backfill incomplete')
  await backfillRows(db, batchSize)
  const proof = await parity(db)
  if (proof.changed || proof.unmatched || proof.responses!==proof.evidence) throw new Error('Survey parity failed')
  const index = await guardCutoverCatalog(db)
  if (index.unconditional) {
    await db.query('DROP INDEX public.user_course_stage_idx')
    await db.query("CREATE UNIQUE INDEX user_course_stage_idx ON public.survey_responses(user_id,course_id,stage) WHERE legacy_course_stage IS TRUE AND course_id IS NOT NULL AND stage IN ('before','after')")
  }
  await db.query(`ALTER TABLE survey_responses ALTER COLUMN assignment_id SET NOT NULL, ALTER COLUMN revision_id SET NOT NULL, ALTER COLUMN definition_hash SET NOT NULL, ALTER COLUMN status SET NOT NULL, ALTER COLUMN context_snapshot SET NOT NULL`)
  await db.query("UPDATE survey_migration_state SET mode='independent',epoch=epoch+1 WHERE id=1")
  await audit(db, 'cutover', authorization ? {...proof, authorization} : proof)
  return proof
}
export async function rollback(pool) {
  return transaction(pool, false, async db => {
    const {rows: [state]} = await db.query('SELECT rollback_allowed FROM survey_migration_state WHERE id=1')
    if (!state.rollback_allowed) throw new Error('Legacy mirror no longer available')
    const {rows:[history]} = await db.query("SELECT EXISTS(SELECT 1 FROM survey_migration_audit WHERE operation='cutover') AS switched")
    if (!history.switched) throw new Error('No successful survey cutover to roll back')
    await db.query("UPDATE survey_migration_state SET mode='legacy',epoch=epoch+1 WHERE id=1")
    const proof = await parity(db)
    await audit(db, 'rollback', proof)
    return proof
  })
}
/** Same insert used by the existing authorized course service; events stay there. */
export async function insertLegacyResponse(db, {userId, courseId, stage, questions, answers, preview}) {
  return db.query(`INSERT INTO survey_responses(user_id,course_id,stage,questions,answers,preview,legacy_course_stage)
    VALUES ($1,$2,$3,$4,$5,$6,true) ON CONFLICT (user_id,course_id,stage)
    WHERE legacy_course_stage IS TRUE AND course_id IS NOT NULL AND stage IN ('before','after') DO NOTHING`,
  [userId, courseId, stage, JSON.stringify(questions), answers === null ? null : JSON.stringify(answers), preview])
}
