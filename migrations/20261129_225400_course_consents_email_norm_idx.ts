import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE INDEX "course_consents_course_email_norm_idx"
    ON "course_consents" USING btree ("course_id", (lower(btrim("email"))));
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP INDEX IF EXISTS "course_consents_course_email_norm_idx";
  `)
}
