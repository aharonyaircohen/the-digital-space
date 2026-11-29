import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_payments_outcome" AS ENUM('enrolled', 'already_enrolled', 'needs_review', 'not_paid', 'failed', 'refunded_access_kept', 'refunded_access_revoked');
  CREATE TYPE "public"."enum_payments_review_reason" AS ENUM('missing_email', 'unknown_course', 'sum_mismatch', 'page_mismatch', 'learner_disabled', 'admin_email', 'invalid_body', 'invalid_learner');
  CREATE TYPE "public"."enum_payments_approve_status" AS ENUM('not_configured', 'queued', 'retrying', 'sent', 'failed');
  ALTER TYPE "public"."enum_domain_events_type" ADD VALUE 'grow_approve_transaction';
  CREATE TABLE "payments" (
    "id" serial PRIMARY KEY NOT NULL,
    "provider" varchar DEFAULT 'grow' NOT NULL,
    "inbox_id" integer,
    "transaction_id" varchar,
    "asmachta" varchar,
    "status_code" varchar,
    "status_text" varchar,
    "sum" numeric(10,2),
    "payments_num" numeric,
    "all_payments_num" numeric,
    "payment_type" varchar,
    "transaction_type_id" varchar,
    "payer_name" varchar,
    "payer_email" varchar,
    "payer_phone" varchar,
    "login_email" varchar,
    "course_id" integer,
    "user_id" integer,
    "page_id" varchar,
    "outcome" "enum_payments_outcome" NOT NULL,
    "review_reason" "enum_payments_review_reason",
    "approve_status" "enum_payments_approve_status" NOT NULL,
    "approval_data" jsonb,
    "paid_at" timestamp(3) with time zone,
    "refunded_at" timestamp(3) with time zone,
    "refunded_by_id" integer,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "domain_events" ALTER COLUMN "user_id" DROP NOT NULL;
  ALTER TABLE "domain_events" ALTER COLUMN "course_id" DROP NOT NULL;
  ALTER TABLE "users" ADD COLUMN "login_email_changed_at" timestamp(3) with time zone;
  ALTER TABLE "users" ADD COLUMN "login_email_changed_by_id" integer;
  ALTER TABLE "courses" ADD COLUMN "grow_webhook_token_hash" varchar;
  ALTER TABLE "courses" ADD COLUMN "grow_page_url" varchar;
  ALTER TABLE "courses" ADD COLUMN "grow_expected_sum" numeric;
  ALTER TABLE "courses" ADD COLUMN "grow_page_id" varchar;
  ALTER TABLE "enrollments" ADD COLUMN "revoked_at" timestamp(3) with time zone;
  ALTER TABLE "enrollments" ADD COLUMN "revoked_reason" text;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "payments_id" integer;
  ALTER TABLE "payments" ADD CONSTRAINT "payments_inbox_id_webhook_inbox_id_fk" FOREIGN KEY ("inbox_id") REFERENCES "public"."webhook_inbox"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payments" ADD CONSTRAINT "payments_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payments" ADD CONSTRAINT "payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payments" ADD CONSTRAINT "payments_refunded_by_id_users_id_fk" FOREIGN KEY ("refunded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE UNIQUE INDEX "payments_inbox_idx" ON "payments" USING btree ("inbox_id");
  CREATE INDEX "payments_course_idx" ON "payments" USING btree ("course_id");
  CREATE INDEX "payments_user_idx" ON "payments" USING btree ("user_id");
  CREATE INDEX "payments_outcome_idx" ON "payments" USING btree ("outcome");
  CREATE INDEX "payments_refunded_by_idx" ON "payments" USING btree ("refunded_by_id");
  CREATE INDEX "payments_updated_at_idx" ON "payments" USING btree ("updated_at");
  CREATE INDEX "payments_created_at_idx" ON "payments" USING btree ("created_at");
  CREATE UNIQUE INDEX "provider_transactionId_idx" ON "payments" USING btree ("provider","transaction_id");
  ALTER TABLE "users" ADD CONSTRAINT "users_login_email_changed_by_id_users_id_fk" FOREIGN KEY ("login_email_changed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_payments_fk" FOREIGN KEY ("payments_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "users_login_email_changed_by_idx" ON "users" USING btree ("login_email_changed_by_id");
  CREATE UNIQUE INDEX "courses_grow_webhook_token_hash_idx" ON "courses" USING btree ("grow_webhook_token_hash");
  CREATE INDEX "payload_locked_documents_rels_payments_id_idx" ON "payload_locked_documents_rels" USING btree ("payments_id");
  ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_progress_references" CHECK ("domain_events"."type"::text = 'grow_approve_transaction' OR ("domain_events"."user_id" IS NOT NULL AND "domain_events"."course_id" IS NOT NULL));`)
}

// Do not run this rollback in production. It deletes revoked enrollments.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payments" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "payments" CASCADE;
  ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_progress_references";
  ALTER TABLE "users" DROP CONSTRAINT "users_login_email_changed_by_id_users_id_fk";


  DELETE FROM "domain_events" WHERE "type" = 'grow_approve_transaction';
  ALTER TABLE "domain_events" ALTER COLUMN "type" SET DATA TYPE text;
  DROP TYPE "public"."enum_domain_events_type";
  CREATE TYPE "public"."enum_domain_events_type" AS ENUM('lesson_completed', 'course_completed', 'survey_before_submitted', 'survey_after_submitted');
  ALTER TABLE "domain_events" ALTER COLUMN "type" SET DATA TYPE "public"."enum_domain_events_type" USING "type"::"public"."enum_domain_events_type";
  DROP INDEX "users_login_email_changed_by_idx";
  DROP INDEX "courses_grow_webhook_token_hash_idx";
  DROP INDEX "payload_locked_documents_rels_payments_id_idx";
  ALTER TABLE "domain_events" ALTER COLUMN "user_id" SET NOT NULL;
  ALTER TABLE "domain_events" ALTER COLUMN "course_id" SET NOT NULL;
  ALTER TABLE "users" DROP COLUMN "login_email_changed_at";
  ALTER TABLE "users" DROP COLUMN "login_email_changed_by_id";
  ALTER TABLE "courses" DROP COLUMN "grow_webhook_token_hash";
  ALTER TABLE "courses" DROP COLUMN "grow_page_url";
  ALTER TABLE "courses" DROP COLUMN "grow_expected_sum";
  ALTER TABLE "courses" DROP COLUMN "grow_page_id";
  DELETE FROM "enrollments" WHERE "revoked_at" IS NOT NULL;
  ALTER TABLE "enrollments" DROP COLUMN "revoked_at";
  ALTER TABLE "enrollments" DROP COLUMN "revoked_reason";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "payments_id";
  DROP TYPE "public"."enum_payments_outcome";
  DROP TYPE "public"."enum_payments_review_reason";
  DROP TYPE "public"."enum_payments_approve_status";`)
}
