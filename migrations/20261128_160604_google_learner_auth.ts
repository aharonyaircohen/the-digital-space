import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "users" ADD COLUMN "name" varchar;
  ALTER TABLE "users" ADD COLUMN "disabled" boolean DEFAULT false NOT NULL;
  ALTER TABLE "users" ADD COLUMN "google_bound_at" timestamp(3) with time zone;
  DELETE FROM "google_learner_attempts";
  DELETE FROM "google_learner_sessions";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "users" DROP COLUMN "name";
  ALTER TABLE "users" DROP COLUMN "disabled";
  ALTER TABLE "users" DROP COLUMN "google_bound_at";`)
}
