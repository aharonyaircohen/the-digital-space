import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_course_emails_status" AS ENUM('draft', 'approved', 'paused');
  CREATE TYPE "public"."enum_course_emails_trigger" AS ENUM('enrollment', 'scheduled');
  CREATE TYPE "public"."enum_email_sends_status" AS ENUM('sending', 'sent', 'failed', 'dead', 'unknown', 'expired');

  CREATE TABLE "course_emails" (
    "id" serial PRIMARY KEY NOT NULL,
    "course_id" integer NOT NULL,
    "key" varchar NOT NULL,
    "title" varchar NOT NULL,
    "status" "enum_course_emails_status" DEFAULT 'draft' NOT NULL,
    "trigger" "enum_course_emails_trigger" DEFAULT 'scheduled' NOT NULL,
    "send_at" timestamp(3) with time zone,
    "send_until" timestamp(3) with time zone,
    "not_before" timestamp(3) with time zone,
    "subject" varchar NOT NULL,
    "body" varchar NOT NULL,
    "cta_label" varchar,
    "cta_url" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  ALTER TABLE "course_emails" ADD CONSTRAINT "course_emails_course_id_courses_id_fk"
    FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;
  CREATE INDEX "course_emails_course_idx" ON "course_emails" USING btree ("course_id");
  CREATE INDEX "course_emails_status_idx" ON "course_emails" USING btree ("status");
  CREATE INDEX "course_emails_send_at_idx" ON "course_emails" USING btree ("send_at");
  CREATE INDEX "course_emails_updated_at_idx" ON "course_emails" USING btree ("updated_at");
  CREATE INDEX "course_emails_created_at_idx" ON "course_emails" USING btree ("created_at");
  CREATE UNIQUE INDEX "course_key_idx" ON "course_emails" USING btree ("course_id","key");

  CREATE TABLE "email_sends" (
    "id" serial PRIMARY KEY NOT NULL,
    "course_email_id" integer NOT NULL,
    "user_id" integer NOT NULL,
    "course_id" integer NOT NULL,
    "status" "enum_email_sends_status" DEFAULT 'sending' NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamp(3) with time zone,
    "sent_at" timestamp(3) with time zone,
    "provider_message_id" varchar,
    "last_error" varchar,
    "idempotency_key" varchar DEFAULT gen_random_uuid() NOT NULL,
    "first_attempted_at" timestamp(3) with time zone,
    "dedupe_until" timestamp(3) with time zone,
    "resolved_by_id" integer,
    "resolved_at" timestamp(3) with time zone,
    "resend_confirmed_not_delivered" boolean DEFAULT false,
    "delivery_uncertain" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  -- A sent email keeps its template; deleting a learner removes their send log.
  ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_course_email_id_course_emails_id_fk"
    FOREIGN KEY ("course_email_id") REFERENCES "public"."course_emails"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_course_id_courses_id_fk"
    FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "email_sends" ADD CONSTRAINT "email_sends_resolved_by_id_users_id_fk"
    FOREIGN KEY ("resolved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "email_sends_resolved_by_idx" ON "email_sends" USING btree ("resolved_by_id");
  CREATE INDEX "email_sends_course_email_idx" ON "email_sends" USING btree ("course_email_id");
  CREATE INDEX "email_sends_user_idx" ON "email_sends" USING btree ("user_id");
  CREATE INDEX "email_sends_course_idx" ON "email_sends" USING btree ("course_id");
  CREATE INDEX "email_sends_status_idx" ON "email_sends" USING btree ("status");
  CREATE INDEX "email_sends_updated_at_idx" ON "email_sends" USING btree ("updated_at");
  CREATE INDEX "email_sends_created_at_idx" ON "email_sends" USING btree ("created_at");
  CREATE UNIQUE INDEX "courseEmail_user_idx" ON "email_sends" USING btree ("course_email_id","user_id");

  ALTER TABLE "enrollments" ADD COLUMN "emails_unsubscribed_at" timestamp(3) with time zone;
  ALTER TABLE "courses" ADD COLUMN "survey_after_opens_at" timestamp(3) with time zone;

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "course_emails_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "email_sends_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_course_emails_fk"
    FOREIGN KEY ("course_emails_id") REFERENCES "public"."course_emails"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_email_sends_fk"
    FOREIGN KEY ("email_sends_id") REFERENCES "public"."email_sends"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_course_emails_id_idx" ON "payload_locked_documents_rels" USING btree ("course_emails_id");
  CREATE INDEX "payload_locked_documents_rels_email_sends_id_idx" ON "payload_locked_documents_rels" USING btree ("email_sends_id");
  `)
}

// Rolling back must never erase who was emailed or who unsubscribed. Refuse while either exists;
// export or deliberately clear that data first. Payload runs this inside one transaction; the locks
// stop the worker or an unsubscribe from writing history between the check and the drop.
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`LOCK TABLE "email_sends", "enrollments" IN ACCESS EXCLUSIVE MODE`)
  const {rows: [history]} = await db.execute(sql`
    SELECT (SELECT count(*) FROM email_sends)::int AS sends,
      (SELECT count(*) FROM enrollments WHERE emails_unsubscribed_at IS NOT NULL)::int AS unsubscribes`)
  if (Number(history?.sends) > 0 || Number(history?.unsubscribes) > 0) {
    throw new Error('Refusing to roll back course emails: email-sends history or unsubscribe records exist.')
  }
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_course_emails_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_email_sends_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_course_emails_id_idx";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_email_sends_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "course_emails_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "email_sends_id";
  ALTER TABLE "enrollments" DROP COLUMN IF EXISTS "emails_unsubscribed_at";
  ALTER TABLE "courses" DROP COLUMN IF EXISTS "survey_after_opens_at";
  DROP TABLE IF EXISTS "email_sends";
  DROP TABLE IF EXISTS "course_emails";
  DROP TYPE IF EXISTS "public"."enum_email_sends_status";
  DROP TYPE IF EXISTS "public"."enum_course_emails_trigger";
  DROP TYPE IF EXISTS "public"."enum_course_emails_status";
  `)
}
