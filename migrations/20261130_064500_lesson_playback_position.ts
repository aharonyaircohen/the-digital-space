import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Additive: existing rows stay NULL, meaning no saved playback position.
  await db.execute(sql`
  ALTER TABLE "lesson_progress" ADD COLUMN "last_position_seconds" integer;
  ALTER TABLE "lesson_progress" ADD COLUMN "last_position_captured_at" timestamptz;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "lesson_progress" DROP COLUMN "last_position_captured_at";
  ALTER TABLE "lesson_progress" DROP COLUMN "last_position_seconds";`)
}
