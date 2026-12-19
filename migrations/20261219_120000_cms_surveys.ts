import { readFile } from 'node:fs/promises'
import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import { defaultQuestions, defaultEnvelope } from '../surveys/domain'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql.raw(await readFile(new URL('../surveys/phase2.sql', import.meta.url), 'utf8')))
  await db.execute(sql.raw(await readFile(new URL('../surveys/constraints.sql', import.meta.url), 'utf8')))
  await db.execute(sql`ALTER TABLE payload_locked_documents_rels
    ADD COLUMN surveys_id integer REFERENCES surveys(id) ON DELETE RESTRICT,
    ADD COLUMN survey_revisions_id integer REFERENCES survey_revisions(id) ON DELETE RESTRICT,
    ADD COLUMN survey_assignments_id integer REFERENCES survey_assignments(id) ON DELETE RESTRICT`)
  await db.execute(sql`INSERT INTO survey_migration_state(id,default_questions,default_envelopes) VALUES(1,${JSON.stringify(defaultQuestions)}::jsonb,${JSON.stringify(defaultEnvelope)}::jsonb)`)
}
export async function down(args: MigrateDownArgs): Promise<void> {
  void args
  throw new Error('Retained survey evidence: use the phase2 rollback selector; destructive down is forbidden')
}
