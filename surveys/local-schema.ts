import {readSurveySQL} from './sql-source.mjs'
import {pgTable, integer, boolean, jsonb, text, timestamp, bigserial} from 'drizzle-orm/pg-core'
import type {Pool} from '../database/transaction'
import {defaultQuestions, defaultEnvelope} from './domain'
const state = pgTable('survey_migration_state', {id: integer().primaryKey(), mode: text().notNull().default('legacy'), checkpoint: integer().notNull().default(0), rollbackAllowed: boolean('rollback_allowed').notNull().default(true), defaultQuestions: jsonb('default_questions').notNull(), defaultEnvelopes: jsonb('default_envelopes').notNull(), epoch: integer().notNull().default(0)})
const evidence = pgTable('survey_migration_evidence', {responseId: integer('response_id').primaryKey(), originalRow: jsonb('original_row').notNull(), originalHash: text('original_hash').notNull(), recordedAt: timestamp('recorded_at', {withTimezone: true}).notNull().defaultNow()})
const audit = pgTable('survey_migration_audit', {id: bigserial({mode: 'number'}).primaryKey(), operation: text().notNull(), checkpoint: integer().notNull(), epoch: integer().notNull(), proof: jsonb().notNull(), createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow()})
export const surveyInternalTables = {survey_migration_state: state, survey_migration_evidence: evidence, survey_migration_audit: audit}
export async function ensureLocalSurveySchema(pool: Pool) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query('SELECT pg_advisory_xact_lock(724021,2)')
    await db.query('INSERT INTO survey_migration_state(id,default_questions,default_envelopes) VALUES(1,$1,$2) ON CONFLICT DO NOTHING', [JSON.stringify(defaultQuestions), JSON.stringify(defaultEnvelope)])
    const {rows: [installed]} = await db.query("SELECT to_regprocedure('cms_survey_hash(jsonb)') IS NOT NULL AS ready")
    const source = await readSurveySQL('phase2.sql')
    if (!installed.ready) {
      await db.query(source.slice(source.indexOf('CREATE FUNCTION cms_survey_hash')))
    }
    // Existing local databases already have the expansion marker. Upgrade the
    // resolver and INSERT trigger under the same fence without replaying expansion.
    await db.query(source.slice(source.indexOf('CREATE OR REPLACE FUNCTION cms_survey_sync_course'),
      source.indexOf('CREATE FUNCTION cms_survey_response_guard')))
    // Schema push can remove SQL-managed indexes; reconcile them on every boot.
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS survey_revision_number ON survey_revisions(survey_id,revision)')
    await db.query('CREATE UNIQUE INDEX IF NOT EXISTS survey_revision_identity ON survey_revisions(id,survey_id)')
    await db.query("CREATE UNIQUE INDEX IF NOT EXISTS survey_assignment_course_stage ON survey_assignments(course_id,stage) WHERE target_type='course' AND stage IN ('before','after') AND archived_at IS NULL")
    await db.query("CREATE UNIQUE INDEX IF NOT EXISTS survey_assignment_lesson_stage ON survey_assignments(lesson_id,stage) WHERE target_type='lesson' AND stage IN ('before','after') AND archived_at IS NULL")
    await db.query(await readSurveySQL('constraints.sql'))
    const {rows: [history]} = await db.query('SELECT epoch>0 AS switched FROM survey_migration_state WHERE id=1')
    // Rollback changes the reader selector, never the successful cutover history.
    if (history.switched) await db.query(`ALTER TABLE survey_responses ALTER COLUMN assignment_id SET NOT NULL,
      ALTER COLUMN revision_id SET NOT NULL, ALTER COLUMN definition_hash SET NOT NULL,
      ALTER COLUMN status SET NOT NULL, ALTER COLUMN context_snapshot SET NOT NULL`)
    await db.query('COMMIT')
  } catch (error) {await db.query('ROLLBACK'); throw error} finally {db.release()}
}
