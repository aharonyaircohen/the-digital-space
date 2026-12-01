import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "email_job_heartbeats" (
    "job" text PRIMARY KEY NOT NULL,
    "started_at" timestamp(3) with time zone NOT NULL,
    "finished_at" timestamp(3) with time zone NOT NULL,
    "status" text NOT NULL,
    "error_code" text,
    "dry_run" boolean,
    "templates" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "email_job_heartbeats_status_check" CHECK ("status" IN ('ok', 'failed'))
  );`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE IF EXISTS "email_job_heartbeats";`)
}
