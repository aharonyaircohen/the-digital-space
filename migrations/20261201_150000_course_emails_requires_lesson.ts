import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "course_emails" ADD COLUMN "requires_lesson_id" integer;
    ALTER TABLE "course_emails" ADD CONSTRAINT "course_emails_requires_lesson_id_lessons_id_fk"
      FOREIGN KEY ("requires_lesson_id") REFERENCES "public"."lessons"("id") ON DELETE set null ON UPDATE no action;
    CREATE INDEX "course_emails_requires_lesson_idx" ON "course_emails" USING btree ("requires_lesson_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "course_emails_requires_lesson_idx";
    ALTER TABLE "course_emails" DROP CONSTRAINT IF EXISTS "course_emails_requires_lesson_id_lessons_id_fk";
    ALTER TABLE "course_emails" DROP COLUMN IF EXISTS "requires_lesson_id";
  `)
}