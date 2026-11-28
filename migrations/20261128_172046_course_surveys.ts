import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_survey_responses_stage" AS ENUM('before', 'after');
  ALTER TYPE "public"."enum_domain_events_type" ADD VALUE 'survey_before_submitted';
  ALTER TYPE "public"."enum_domain_events_type" ADD VALUE 'survey_after_submitted';
  CREATE TABLE "survey_responses" (
   "id" serial PRIMARY KEY NOT NULL,
   "user_id" integer NOT NULL,
   "course_id" integer NOT NULL,
   "stage" "enum_survey_responses_stage" NOT NULL,
   "questions" jsonb NOT NULL,
   "answers" jsonb,
   "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
   "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "courses" ADD COLUMN "survey_enabled" boolean DEFAULT false;
  ALTER TABLE "courses" ADD COLUMN "survey_required" boolean DEFAULT true;
  ALTER TABLE "courses" ADD COLUMN "survey_questions" jsonb DEFAULT '[{"kind":"scale","label":"עד כמה את/ה מרגיש/ה בטוח/ה בידע שלך בנושא הקורס?","low":"כלל לא","high":"במידה רבה מאוד"}]'::jsonb;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "survey_responses_id" integer;
  ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "survey_responses_user_idx" ON "survey_responses" USING btree ("user_id");
  CREATE INDEX "survey_responses_course_idx" ON "survey_responses" USING btree ("course_id");
  CREATE INDEX "survey_responses_updated_at_idx" ON "survey_responses" USING btree ("updated_at");
  CREATE INDEX "survey_responses_created_at_idx" ON "survey_responses" USING btree ("created_at");
  CREATE UNIQUE INDEX "user_course_stage_idx" ON "survey_responses" USING btree ("user_id","course_id","stage");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_survey_responses_fk" FOREIGN KEY ("survey_responses_id") REFERENCES "public"."survey_responses"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_survey_responses_id_idx" ON "payload_locked_documents_rels" USING btree ("survey_responses_id");
  -- Submission holds a course row lock. The volatile trigger reads a fresh
  -- snapshot after an UPDATE waited for a concurrent response to commit.
  CREATE FUNCTION public.lock_course_survey_after_response() RETURNS trigger
  LANGUAGE plpgsql VOLATILE AS $$
  BEGIN
    IF (NEW.survey_questions IS DISTINCT FROM OLD.survey_questions
        OR (OLD.survey_enabled IS TRUE AND NEW.survey_enabled IS NOT TRUE))
      AND EXISTS (SELECT 1 FROM public.survey_responses WHERE course_id = OLD.id AND answers IS NOT NULL)
    THEN
      RAISE EXCEPTION 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.'
        USING ERRCODE = '23514', CONSTRAINT = 'courses_survey_response_lock';
    END IF;
    RETURN NEW;
  END;
  $$;
  CREATE TRIGGER courses_survey_response_lock
    BEFORE UPDATE OF survey_questions, survey_enabled ON public.courses
    FOR EACH ROW EXECUTE FUNCTION public.lock_course_survey_after_response();`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "survey_responses_id";
  DROP TRIGGER courses_survey_response_lock ON public.courses;
  DROP FUNCTION public.lock_course_survey_after_response();
  DROP TABLE "survey_responses";
  DROP TYPE "public"."enum_survey_responses_stage";
  DELETE FROM "domain_events" WHERE "type" IN ('survey_before_submitted', 'survey_after_submitted');
  ALTER TABLE "domain_events" ALTER COLUMN "type" SET DATA TYPE text;
  DROP TYPE "public"."enum_domain_events_type";
  CREATE TYPE "public"."enum_domain_events_type" AS ENUM('lesson_completed', 'course_completed');
  ALTER TABLE "domain_events" ALTER COLUMN "type" SET DATA TYPE "public"."enum_domain_events_type" USING "type"::"public"."enum_domain_events_type";
  ALTER TABLE "courses" DROP COLUMN "survey_enabled";
  ALTER TABLE "courses" DROP COLUMN "survey_required";
  ALTER TABLE "courses" DROP COLUMN "survey_questions";`)
}
