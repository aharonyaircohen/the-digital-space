import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Additive and nullable: existing lessons keep NULL until a player reports a
  // duration, so the recordings list omits the value instead of showing 0:00.
  await db.execute(sql`
  ALTER TABLE "lessons" ADD COLUMN "duration_seconds" integer;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "lessons" DROP COLUMN "duration_seconds";`)
}
