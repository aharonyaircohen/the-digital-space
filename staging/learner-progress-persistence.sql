-- Synthetic proof only. Not registered as an application migration.
BEGIN;
CREATE SCHEMA learner_progress_qa;
REVOKE ALL ON SCHEMA learner_progress_qa FROM PUBLIC;
CREATE TABLE learner_progress_qa.completion (
  enrollment_id integer NOT NULL CHECK (enrollment_id > 0),
  lesson_id integer NOT NULL CHECK (lesson_id > 0),
  user_id integer NOT NULL CHECK (user_id > 0),
  course_id integer NOT NULL CHECK (course_id > 0),
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (enrollment_id,lesson_id)
);
-- Actor/enrollment and reviewed lesson timestamp must come from the trusted app.
-- Protect against removed/reassigned grants or lessons during the write.
CREATE FUNCTION learner_progress_qa.apply(
  p_actor integer, p_enrollment integer, p_course integer, p_lesson integer,
  p_lesson_revision timestamptz, p_mark boolean
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  affected integer;
BEGIN
  IF p_mark IS NULL OR p_lesson_revision IS NULL THEN RETURN 'unavailable'; END IF;
  PERFORM 1 FROM public.enrollments e
    JOIN public.courses c ON c.id = e.course_id
    JOIN public.lessons l ON l.course_id = c.id
  WHERE e.id=p_enrollment AND e.user_id=p_actor AND c.id=p_course AND c.state='published'
    AND l.id=p_lesson AND l.updated_at=p_lesson_revision
  FOR SHARE OF e,c,l;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  IF p_mark THEN
    INSERT INTO learner_progress_qa.completion (enrollment_id,lesson_id,user_id,course_id)
      VALUES(p_enrollment,p_lesson,p_actor,p_course)
      ON CONFLICT(enrollment_id,lesson_id) DO NOTHING;
    IF FOUND THEN RETURN 'marked'; END IF;
  ELSE
    DELETE FROM learner_progress_qa.completion
     WHERE enrollment_id=p_enrollment AND lesson_id=p_lesson AND user_id=p_actor AND course_id=p_course;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected > 0 THEN RETURN 'unmarked'; END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM learner_progress_qa.completion
            WHERE enrollment_id=p_enrollment AND lesson_id=p_lesson
              AND (user_id,course_id) IS DISTINCT FROM (p_actor,p_course)) THEN
    RETURN 'unavailable';
  END IF;
  RETURN CASE WHEN p_mark THEN 'marked' ELSE 'unmarked' END;
END;
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA learner_progress_qa FROM PUBLIC;
COMMIT;
