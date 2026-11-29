import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Payload's lockSurveyEdits freezes both question sets and the envelope copy, so the
  // database must enforce the same rule for direct SQL writers. Keep the original
  // exception text, ERRCODE and constraint name so existing callers see one lock.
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
  $$;
  -- UPDATE OF must list every guarded column: an envelope-only UPDATE has to fire the trigger.
  DROP TRIGGER IF EXISTS courses_survey_response_lock ON public.courses;
  CREATE TRIGGER courses_survey_response_lock
    BEFORE UPDATE OF survey_questions, survey_questions_after, survey_enabled,
      survey_before_title, survey_before_intro, survey_before_thanks, survey_before_submit_label,
      survey_after_title, survey_after_intro, survey_after_thanks, survey_after_submit_label
    ON public.courses
    FOR EACH ROW EXECUTE FUNCTION public.lock_course_survey_after_response();`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Restore only the function and trigger from 20261128_172046_course_surveys.
  // The closing-set, envelope columns and survey_responses rows stay untouched.
  await db.execute(sql`
  CREATE OR REPLACE FUNCTION public.lock_course_survey_after_response() RETURNS trigger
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
  DROP TRIGGER IF EXISTS courses_survey_response_lock ON public.courses;
  CREATE TRIGGER courses_survey_response_lock
    BEFORE UPDATE OF survey_questions, survey_enabled ON public.courses
    FOR EACH ROW EXECUTE FUNCTION public.lock_course_survey_after_response();`)
}
