import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_questions_after" jsonb;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_before_title" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_before_intro" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_before_thanks" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_before_submit_label" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_after_title" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_after_intro" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_after_thanks" varchar;
  ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "survey_after_submit_label" varchar;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Additive rollback only: drops the new envelope and after-question columns.
  // Existing survey_questions and survey_responses rows are left intact.
  await db.execute(sql`
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_questions_after";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_before_title";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_before_intro";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_before_thanks";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_before_submit_label";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_after_title";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_after_intro";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_after_thanks";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_after_submit_label";
  `)
}
