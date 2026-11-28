import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_lessons_state" AS ENUM('published', 'draft');
  CREATE TYPE "public"."enum_lesson_progress_status" AS ENUM('not_started', 'in_progress', 'completed');
  CREATE TYPE "public"."enum_domain_events_type" AS ENUM('lesson_completed', 'course_completed');
  CREATE TABLE "lesson_progress" (
    "id" serial PRIMARY KEY NOT NULL,
    "user_id" integer NOT NULL,
    "lesson_id" integer NOT NULL,
    "status" "enum_lesson_progress_status" DEFAULT 'not_started' NOT NULL,
    "first_viewed_at" timestamp(3) with time zone,
    "completed_at" timestamp(3) with time zone,
    "last_viewed_at" timestamp(3) with time zone,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE "domain_events" (
    "id" serial PRIMARY KEY NOT NULL,
    "type" "enum_domain_events_type" NOT NULL,
    "user_id" integer NOT NULL,
    "course_id" integer NOT NULL,
    "payload" jsonb NOT NULL,
    "idempotency_key" varchar NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_error" text,
    "processed_at" timestamp(3) with time zone,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "lessons" ADD COLUMN "state" "enum_lessons_state" DEFAULT 'published' NOT NULL;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "lesson_progress_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "domain_events_id" integer;
  ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "lesson_progress_user_idx" ON "lesson_progress" USING btree ("user_id");
  CREATE INDEX "lesson_progress_lesson_idx" ON "lesson_progress" USING btree ("lesson_id");
  CREATE INDEX "lesson_progress_updated_at_idx" ON "lesson_progress" USING btree ("updated_at");
  CREATE INDEX "lesson_progress_created_at_idx" ON "lesson_progress" USING btree ("created_at");
  CREATE UNIQUE INDEX "user_lesson_idx" ON "lesson_progress" USING btree ("user_id","lesson_id");
  CREATE INDEX "domain_events_user_id_idx" ON "domain_events" USING btree ("user_id");
  CREATE INDEX "domain_events_course_id_idx" ON "domain_events" USING btree ("course_id");
  CREATE UNIQUE INDEX "domain_events_idempotency_key_idx" ON "domain_events" USING btree ("idempotency_key");
  CREATE INDEX "domain_events_updated_at_idx" ON "domain_events" USING btree ("updated_at");
  CREATE INDEX "domain_events_created_at_idx" ON "domain_events" USING btree ("created_at");
  CREATE INDEX "domain_events_processed_at_idx" ON "domain_events" USING btree ("processed_at") WHERE "domain_events"."processed_at" IS NULL;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_lesson_progress_fk" FOREIGN KEY ("lesson_progress_id") REFERENCES "public"."lesson_progress"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_domain_events_fk" FOREIGN KEY ("domain_events_id") REFERENCES "public"."domain_events"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_lesson_progress_id_idx" ON "payload_locked_documents_rels" USING btree ("lesson_progress_id");
  CREATE INDEX "payload_locked_documents_rels_domain_events_id_idx" ON "payload_locked_documents_rels" USING btree ("domain_events_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "lesson_progress_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "domain_events_id";
  DROP TABLE "lesson_progress";
  DROP TABLE "domain_events";
  ALTER TABLE "lessons" DROP COLUMN "state";
  DROP TYPE "public"."enum_lessons_state";
  DROP TYPE "public"."enum_lesson_progress_status";
  DROP TYPE "public"."enum_domain_events_type";`)
}
