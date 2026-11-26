-- Isolated synthetic prototype only. Deliberately not in migrations/index.ts.
BEGIN;
CREATE SCHEMA survey_pilot_qa;
REVOKE ALL ON SCHEMA survey_pilot_qa FROM PUBLIC;

CREATE FUNCTION survey_pilot_qa.valid_basis_members(members integer[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT cardinality(members) > 0 AND cardinality(members) = count(DISTINCT enrollment_id)
    AND bool_and(enrollment_id > 0) FROM unnest(members) AS n(enrollment_id)
$$;

CREATE TABLE survey_pilot_qa.basis (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id integer NOT NULL CHECK (course_id > 0),
  cohort_id integer NOT NULL CHECK (cohort_id > 0),
  version integer NOT NULL CHECK (version > 0),
  question text NOT NULL CHECK (length(btrim(question)) > 0),
  eligible_enrollment_ids integer[] NOT NULL CHECK (survey_pilot_qa.valid_basis_members(eligible_enrollment_ids)),
  UNIQUE (course_id, cohort_id, version)
);
CREATE FUNCTION survey_pilot_qa.reject_basis_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'survey basis is immutable';
END;
$$;
CREATE TRIGGER frozen_basis BEFORE UPDATE OR DELETE ON survey_pilot_qa.basis
  FOR EACH ROW EXECUTE FUNCTION survey_pilot_qa.reject_basis_edit();

CREATE TABLE survey_pilot_qa.assignment (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  basis_id integer NOT NULL REFERENCES survey_pilot_qa.basis(id),
  phase text NOT NULL CHECK (phase IN ('before', 'after')),
  is_open boolean NOT NULL DEFAULT false,
  UNIQUE (basis_id, phase)
);
CREATE FUNCTION survey_pilot_qa.reject_assignment_identity_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'survey assignment identity is immutable';
  END IF;
  IF (OLD.id, OLD.basis_id, OLD.phase) IS DISTINCT FROM (NEW.id, NEW.basis_id, NEW.phase) THEN
    RAISE EXCEPTION 'survey assignment identity is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stable_assignment BEFORE UPDATE OR DELETE ON survey_pilot_qa.assignment
  FOR EACH ROW EXECUTE FUNCTION survey_pilot_qa.reject_assignment_identity_change();

CREATE TABLE survey_pilot_qa.answer (
  assignment_id integer NOT NULL REFERENCES survey_pilot_qa.assignment(id),
  enrollment_id integer NOT NULL CHECK (enrollment_id > 0),
  user_id integer NOT NULL CHECK (user_id > 0),
  score integer NOT NULL CHECK (score BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, enrollment_id)
);

-- Internal server calls only; the app must supply the session's learner ID, never a request field.
-- Lock eligibility against concurrent close, course state change and enrollment removal.
CREATE FUNCTION survey_pilot_qa.submit(
  p_assignment integer, p_actor integer, p_score integer
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  assignment_row record;
  grant_id integer;
BEGIN
  IF p_score IS NULL OR p_score NOT BETWEEN 1 AND 5 THEN RETURN 'invalid'; END IF;
  SELECT a.id, b.course_id, b.eligible_enrollment_ids INTO assignment_row
  FROM survey_pilot_qa.assignment a
  JOIN survey_pilot_qa.basis b ON b.id = a.basis_id
  WHERE a.id = p_assignment AND a.is_open
  FOR SHARE OF a;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  SELECT e.id INTO grant_id
  FROM public.enrollments e JOIN public.courses c ON c.id = e.course_id
  WHERE e.user_id = p_actor AND c.id = assignment_row.course_id AND c.state = 'published'
    AND e.id = ANY (assignment_row.eligible_enrollment_ids)
  FOR SHARE OF e, c;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;
  INSERT INTO survey_pilot_qa.answer(assignment_id, enrollment_id, user_id, score)
    VALUES (p_assignment, grant_id, p_actor, p_score)
    ON CONFLICT (assignment_id, enrollment_id) DO NOTHING;
  IF FOUND THEN RETURN 'inserted'; END IF;
  RETURN 'duplicate';
END;
$$;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA survey_pilot_qa FROM PUBLIC;
COMMIT;
