import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Additive: existing rows stay NULL, which means already released to learners.
  await db.execute(sql`
  ALTER TABLE "lessons" ADD COLUMN "publish_at" timestamp(3) with time zone;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "lessons" DROP COLUMN "publish_at";`)
}
