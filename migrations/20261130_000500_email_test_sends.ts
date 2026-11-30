import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "email_test_sends" (
    "id" serial PRIMARY KEY NOT NULL,
    "course_email_id" integer,
    "admin_id" integer,
    "recipient" varchar NOT NULL,
    "status" varchar DEFAULT 'pending' NOT NULL,
    "provider_message_id" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "email_test_sends_status_check" CHECK ("status" IN ('pending', 'sent', 'failed', 'unknown'))
  );

  ALTER TABLE "email_test_sends" ADD CONSTRAINT "email_test_sends_course_email_id_course_emails_id_fk"
    FOREIGN KEY ("course_email_id") REFERENCES "public"."course_emails"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "email_test_sends" ADD CONSTRAINT "email_test_sends_admin_id_users_id_fk"
    FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "email_test_sends_course_email_idx" ON "email_test_sends" USING btree ("course_email_id");
  CREATE INDEX "email_test_sends_admin_idx" ON "email_test_sends" USING btree ("admin_id");
  CREATE INDEX "email_test_sends_status_idx" ON "email_test_sends" USING btree ("status");
  CREATE INDEX "email_test_sends_updated_at_idx" ON "email_test_sends" USING btree ("updated_at");
  CREATE INDEX "email_test_sends_created_at_idx" ON "email_test_sends" USING btree ("created_at");
  CREATE INDEX "email_test_sends_admin_created_at_idx" ON "email_test_sends" USING btree ("admin_id", "created_at");

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "email_test_sends_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_email_test_sends_fk"
    FOREIGN KEY ("email_test_sends_id") REFERENCES "public"."email_test_sends"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_email_test_sends_id_idx"
    ON "payload_locked_documents_rels" USING btree ("email_test_sends_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_email_test_sends_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_email_test_sends_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "email_test_sends_id";
  DROP TABLE IF EXISTS "email_test_sends";
  `)
}
