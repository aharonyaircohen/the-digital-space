-- Execute only against an empty migrated IPv4 fixture: psql -X -v ON_ERROR_STOP=1 -f tests/prove-survey-v2.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL course.survey_v2_fixture='on';
\ir ../staging/survey-v2-fixture.sql
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users) OR EXISTS (SELECT 1 FROM public.courses) OR
    EXISTS (SELECT 1 FROM public.enrollments) THEN RAISE EXCEPTION 'Disposable fixture must be empty'; END IF;
  INSERT INTO public.users(id,role,email) VALUES
    (900101,'learner','qa-v2-a@example.invalid'),(900102,'learner','qa-v2-b@example.invalid');
  INSERT INTO public.courses(id,title,state) VALUES
    (900201,'Synthetic V2 course','published'),(900202,'Other synthetic course','published');
  INSERT INTO public.enrollments(id,user_id,course_id) VALUES
    (900301,900101,900201),(900302,900102,900202);
  INSERT INTO survey_v2_qa.basis VALUES(1,900201,1,1,1,2);
  -- Deliberately include other-course live enrollment in snapshot to exercise recheck.
  INSERT INTO survey_v2_qa.member VALUES(1,900301),(1,900302);
  INSERT INTO survey_v2_qa.assignment VALUES(1,'before',true),(1,'during',false),(1,'after',false);
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'before',2,NULL)<>'stored'
  THEN RAISE EXCEPTION 'Expected original answer'; END IF;
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'before',3,NULL)<>'duplicate'
    OR survey_v2_qa.submit(900101,900301,900201,2,1,'before',2,NULL)<>'unavailable'
    OR survey_v2_qa.submit(900102,900302,900201,1,1,'before',2,NULL)<>'unavailable'
    OR survey_v2_qa.submit(900102,900301,900201,1,1,'before',2,NULL)<>'unavailable'
    OR survey_v2_qa.submit(900101,900301,900201,1,1,'after',2,NULL)<>'unavailable'
    OR survey_v2_qa.submit(900101,900301,900201,1,1,'before',2,1)<>'invalid'
  THEN RAISE EXCEPTION 'Unexpected V2 intake outcome'; END IF;
  UPDATE survey_v2_qa.assignment SET is_open=false WHERE phase='before';
  UPDATE survey_v2_qa.assignment SET is_open=true WHERE phase='during';
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'during',4,7)<>'unavailable'
    OR survey_v2_qa.submit(900101,900301,900201,1,1,'during',4,2)<>'stored'
  THEN RAISE EXCEPTION 'Unexpected midpoint outcome'; END IF;
  UPDATE survey_v2_qa.assignment SET is_open=false WHERE phase='during';
  UPDATE survey_v2_qa.assignment SET is_open=true WHERE phase='before';
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'before',4,NULL)<>'duplicate'
  THEN RAISE EXCEPTION 'Reopening allowed a replacement before answer'; END IF;
  UPDATE survey_v2_qa.assignment SET is_open=false WHERE phase='before';
  UPDATE survey_v2_qa.assignment SET is_open=true WHERE phase='after';
  PERFORM set_config('course.survey_v2_fixture','off',true);
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'after',5,NULL)<>'unavailable'
    OR (SELECT count(*) FROM survey_v2_qa.answer)<>2
  THEN RAISE EXCEPTION 'Disabled V2 intake accepted an otherwise eligible write'; END IF;
  PERFORM set_config('course.survey_v2_fixture','on',true);
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'after',5,NULL)<>'stored'
  THEN RAISE EXCEPTION 'Expected eligible after answer'; END IF;
  DELETE FROM public.enrollments WHERE id=900301;
  INSERT INTO public.enrollments(id,user_id,course_id) VALUES(900303,900101,900201);
  IF survey_v2_qa.submit(900101,900301,900201,1,1,'after',5,NULL)<>'unavailable'
    OR survey_v2_qa.submit(900101,900303,900201,1,1,'after',5,NULL)<>'unavailable'
    OR (SELECT count(*) FROM survey_v2_qa.answer)<>3
  THEN RAISE EXCEPTION 'Revoked or replacement grant affected frozen results'; END IF;
END;
$$;
ROLLBACK;
DO $$
BEGIN
  IF to_regnamespace('survey_v2_qa') IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.users WHERE id BETWEEN 900101 AND 900102)
    OR EXISTS (SELECT 1 FROM public.courses WHERE id BETWEEN 900201 AND 900202)
    OR EXISTS (SELECT 1 FROM public.enrollments WHERE id BETWEEN 900301 AND 900303)
  THEN RAISE EXCEPTION 'V2 fixture did not roll back'; END IF;
END;
$$;
