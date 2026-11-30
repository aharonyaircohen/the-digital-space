import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "users" ADD COLUMN "test_user" boolean DEFAULT false NOT NULL;`)

  // Update the lock function to ignore test user responses. The trigger itself
  // does not need recreating because it already calls this function.
  await db.execute(sql`
  CREATE OR REPLACE FUNCTION public.lock_course_survey_after_response() RETURNS trigger
  LANGUAGE plpgsql VOLATILE AS $$
  BEGIN
    IF (
      NEW.survey_questions IS DISTINCT FROM OLD.survey_questions
      OR NEW.survey_questions_after IS DISTINCT FROM OLD.survey_questions_after
      OR NEW.survey_before_title IS DISTINCT FROM OLD.survey_before_title
      OR NEW.survey_before_intro IS DISTINCT FROM OLD.survey_before_intro
      OR NEW.survey_before_thanks IS DISTINCT FROM OLD.survey_before_thanks
      OR NEW.survey_before_submit_label IS DISTINCT FROM OLD.survey_before_submit_label
      OR NEW.survey_after_title IS DISTINCT FROM OLD.survey_after_title
      OR NEW.survey_after_intro IS DISTINCT FROM OLD.survey_after_intro
      OR NEW.survey_after_thanks IS DISTINCT FROM OLD.survey_after_thanks
      OR NEW.survey_after_submit_label IS DISTINCT FROM OLD.survey_after_submit_label
      OR (OLD.survey_enabled IS TRUE AND NEW.survey_enabled IS NOT TRUE)
    )
      AND EXISTS (
        SELECT 1 FROM public.survey_responses sr
        JOIN public.users u ON u.id = sr.user_id
        WHERE sr.course_id = OLD.id AND sr.answers IS NOT NULL AND NOT u.test_user
      )
    THEN
      RAISE EXCEPTION 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.'
        USING ERRCODE = '23514', CONSTRAINT = 'courses_survey_response_lock';
    END IF;
    RETURN NEW;
  END;
  $$;`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Restore the function exactly as in 20261129_230000_survey_response_lock.ts up()
  await db.execute(sql`
  CREATE OR REPLACE FUNCTION public.lock_course_survey_after_response() RETURNS trigger
  LANGUAGE plpgsql VOLATILE AS $$
  BEGIN
    IF (
      NEW.survey_questions IS DISTINCT FROM OLD.survey_questions
      OR NEW.survey_questions_after IS DISTINCT FROM OLD.survey_questions_after
      OR NEW.survey_before_title IS DISTINCT FROM OLD.survey_before_title
      OR NEW.survey_before_intro IS DISTINCT FROM OLD.survey_before_intro
      OR NEW.survey_before_thanks IS DISTINCT FROM OLD.survey_before_thanks
      OR NEW.survey_before_submit_label IS DISTINCT FROM OLD.survey_before_submit_label
      OR NEW.survey_after_title IS DISTINCT FROM OLD.survey_after_title
      OR NEW.survey_after_intro IS DISTINCT FROM OLD.survey_after_intro
      OR NEW.survey_after_thanks IS DISTINCT FROM OLD.survey_after_thanks
      OR NEW.survey_after_submit_label IS DISTINCT FROM OLD.survey_after_submit_label
      OR (OLD.survey_enabled IS TRUE AND NEW.survey_enabled IS NOT TRUE)
    )
      AND EXISTS (SELECT 1 FROM public.survey_responses WHERE course_id = OLD.id AND answers IS NOT NULL)
    THEN
      RAISE EXCEPTION 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.'
        USING ERRCODE = '23514', CONSTRAINT = 'courses_survey_response_lock';
    END IF;
    RETURN NEW;
  END;
  $$;`)

  await db.execute(sql`
  ALTER TABLE "users" DROP COLUMN "test_user";`)
}