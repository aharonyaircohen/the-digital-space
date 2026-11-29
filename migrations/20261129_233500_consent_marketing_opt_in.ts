import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "course_consents" ADD COLUMN "marketing_opt_in" boolean DEFAULT false NOT NULL;
  ALTER TABLE "course_consents" ADD COLUMN "marketing_wording_version" varchar DEFAULT '' NOT NULL;
  ALTER TABLE "course_consents" ADD COLUMN "marketing_wording" varchar DEFAULT '' NOT NULL;
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "course_consents" DROP COLUMN "marketing_opt_in";
  ALTER TABLE "course_consents" DROP COLUMN "marketing_wording_version";
  ALTER TABLE "course_consents" DROP COLUMN "marketing_wording";
  `)
}
