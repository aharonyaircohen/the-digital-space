-- Inert V2 synthetic fixture schema. No live registration or V1 dependency.
DO $$
BEGIN
  IF current_database() <> 'course_survey_v2_qa' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('course.survey_v2_fixture', true) IS DISTINCT FROM 'on'
    OR to_regclass('public.enrollments') IS NULL THEN
    RAISE EXCEPTION 'Requires explicitly enabled named IPv4 disposable survey V2 fixture';
  END IF;
END;
$$;
CREATE SCHEMA survey_v2_qa;
REVOKE ALL ON SCHEMA survey_v2_qa FROM PUBLIC;
-- Exactly one reviewed frozen configuration; only fixture setup owns these tables.
CREATE TABLE survey_v2_qa.basis (
  id integer PRIMARY KEY CHECK (id=1),
  course_id integer NOT NULL REFERENCES public.courses(id),
  cohort_id integer NOT NULL CHECK (cohort_id>0),
  version_id integer NOT NULL CHECK (version_id>0),
  option_a integer NOT NULL CHECK (option_a>0),
  option_b integer NOT NULL CHECK (option_b>0 AND option_b<>option_a)
);
CREATE TABLE survey_v2_qa.member (
  basis_id integer REFERENCES survey_v2_qa.basis(id),
  -- Snapshot identity intentionally survives enrollment deletion; submit rechecks live grant.
  enrollment_id integer CHECK (enrollment_id>0),
  PRIMARY KEY (basis_id,enrollment_id)
);
CREATE TABLE survey_v2_qa.assignment (
  basis_id integer REFERENCES survey_v2_qa.basis(id),
  phase text NOT NULL CHECK (phase IN ('before','during','after')),
  is_open boolean NOT NULL DEFAULT false,
  PRIMARY KEY (basis_id,phase)
);
CREATE UNIQUE INDEX one_open_stage_per_basis ON survey_v2_qa.assignment (basis_id) WHERE is_open;
CREATE TABLE survey_v2_qa.answer (
  basis_id integer,
  enrollment_id integer,
  phase text,
  score integer NOT NULL CHECK (score BETWEEN 1 AND 5),
  option_id integer CHECK (option_id IS NULL OR (phase='during' AND option_id>0)),
  PRIMARY KEY (basis_id,phase,enrollment_id),
  FOREIGN KEY (basis_id,phase) REFERENCES survey_v2_qa.assignment(basis_id,phase),
  FOREIGN KEY (basis_id,enrollment_id) REFERENCES survey_v2_qa.member(basis_id,enrollment_id)
);
CREATE FUNCTION survey_v2_qa.submit(p_actor integer,p_enrollment integer,p_course integer,p_cohort integer,p_version integer,p_phase text,p_score integer,p_option integer)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF current_database() <> 'course_survey_v2_qa' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('course.survey_v2_fixture', true) IS DISTINCT FROM 'on' THEN RETURN 'unavailable'; END IF;
  IF p_phase IS NULL OR p_phase NOT IN ('before','during','after') OR p_score IS NULL OR p_score NOT BETWEEN 1 AND 5
    OR (p_option IS NOT NULL AND p_phase<>'during') THEN RETURN 'invalid'; END IF;
  -- The caller would supply the verified actor/current grant, never trust request actor IDs.
  PERFORM 1 FROM survey_v2_qa.basis b
    JOIN survey_v2_qa.member m ON m.basis_id=b.id
    JOIN survey_v2_qa.assignment a ON a.basis_id=b.id
    JOIN public.enrollments e ON e.id=m.enrollment_id AND e.course_id=b.course_id
    JOIN public.courses c ON c.id=b.course_id AND c.state='published'
    JOIN public.users u ON u.id=e.user_id AND u.role='learner'
    WHERE b.id=1 AND b.course_id=p_course AND b.cohort_id=p_cohort AND b.version_id=p_version
      AND e.id=p_enrollment AND u.id=p_actor AND a.phase=p_phase AND a.is_open
      AND (p_option IS NULL OR p_option IN (b.option_a,b.option_b))
    FOR SHARE OF b,m,a,e,c,u;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  INSERT INTO survey_v2_qa.answer(basis_id,enrollment_id,phase,score,option_id)
    VALUES(1,p_enrollment,p_phase,p_score,p_option)
    ON CONFLICT(basis_id,phase,enrollment_id) DO NOTHING;
  IF FOUND THEN RETURN 'stored'; END IF;
  RETURN 'duplicate';
END;
$$;
REVOKE ALL ON ALL TABLES IN SCHEMA survey_v2_qa FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA survey_v2_qa FROM PUBLIC;
