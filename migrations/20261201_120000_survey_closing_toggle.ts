import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "courses" ADD COLUMN "survey_closing_enabled" boolean DEFAULT false;`)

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
      OR (OLD.survey_closing_enabled IS TRUE AND NEW.survey_closing_enabled IS NOT TRUE)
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
  $$;
  DROP TRIGGER IF EXISTS courses_survey_response_lock ON public.courses;
  CREATE TRIGGER courses_survey_response_lock
    BEFORE UPDATE OF survey_questions, survey_questions_after, survey_enabled, survey_closing_enabled,
      survey_before_title, survey_before_intro, survey_before_thanks, survey_before_submit_label,
      survey_after_title, survey_after_intro, survey_after_thanks, survey_after_submit_label
    ON public.courses
    FOR EACH ROW EXECUTE FUNCTION public.lock_course_survey_after_response();`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Restore the function and trigger exactly as in 20261130_173000_user_test_flag.ts up()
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
  $$;
  DROP TRIGGER IF EXISTS courses_survey_response_lock ON public.courses;
  CREATE TRIGGER courses_survey_response_lock
    BEFORE UPDATE OF survey_questions, survey_questions_after, survey_enabled,
      survey_before_title, survey_before_intro, survey_before_thanks, survey_before_submit_label,
      survey_after_title, survey_after_intro, survey_after_thanks, survey_after_submit_label
    ON public.courses
    FOR EACH ROW EXECUTE FUNCTION public.lock_course_survey_after_response();`)

  await db.execute(sql`
  ALTER TABLE "courses" DROP COLUMN "survey_closing_enabled";`)
}
