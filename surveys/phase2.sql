-- Additive expansion. All retained evidence uses RESTRICT; rollback never drops data.
ALTER TYPE enum_survey_responses_stage ADD VALUE IF NOT EXISTS 'custom';
CREATE TYPE enum_surveys_status AS ENUM('draft','published');
CREATE TYPE enum__surveys_v_version_status AS ENUM('draft','published');
CREATE TABLE surveys (
 id serial PRIMARY KEY, slug varchar NOT NULL UNIQUE, title varchar NOT NULL,
 archived_at timestamptz, archived_by_id integer REFERENCES users(id) ON DELETE RESTRICT,
 archive_reason varchar, current_revision_id integer, legacy_identity varchar UNIQUE, _status enum_surveys_status DEFAULT 'draft',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE survey_revisions (
 id serial PRIMARY KEY, survey_id integer NOT NULL REFERENCES surveys(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>=1), status varchar NOT NULL CHECK(status IN ('draft','published')),
 title varchar, intro varchar, thanks varchar, submit_label varchar, questions jsonb NOT NULL,
 raw_questions jsonb NOT NULL, envelope_provenance varchar NOT NULL,
 schema_hash varchar NOT NULL, published_at timestamptz, published_by_id integer REFERENCES users(id) ON DELETE RESTRICT,
 legacy_snapshot_key varchar UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(survey_id,revision), UNIQUE(id,survey_id)
);
ALTER TABLE surveys ADD CONSTRAINT surveys_current_revision_fk FOREIGN KEY(current_revision_id,id) REFERENCES survey_revisions(id,survey_id) ON DELETE RESTRICT;
CREATE TABLE survey_assignments (
 id serial PRIMARY KEY, key varchar NOT NULL UNIQUE,
 survey_id integer NOT NULL REFERENCES surveys(id) ON DELETE RESTRICT,
 revision_id integer NOT NULL, target_type varchar NOT NULL CHECK(target_type IN ('course','lesson','standalone')),
 course_id integer REFERENCES courses(id) ON DELETE RESTRICT, lesson_id integer REFERENCES lessons(id) ON DELETE RESTRICT,
 standalone_slug varchar UNIQUE, stage varchar NOT NULL CHECK(stage IN ('before','after','custom')),
 enabled boolean NOT NULL DEFAULT false, required boolean NOT NULL DEFAULT true,
 opens_at timestamptz, closes_at timestamptz, audience varchar NOT NULL DEFAULT 'enrolled' CHECK(audience IN ('enrolled','authenticated')),
 archived_at timestamptz, archived_by_id integer REFERENCES users(id) ON DELETE RESTRICT, archive_reason varchar,
 legacy_source jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(revision_id,survey_id) REFERENCES survey_revisions(id,survey_id) ON DELETE RESTRICT,
 CHECK(opens_at IS NULL OR closes_at IS NULL OR opens_at<closes_at),
 CHECK((target_type='course' AND course_id IS NOT NULL AND lesson_id IS NULL AND standalone_slug IS NULL)
 OR (target_type='lesson' AND course_id IS NOT NULL AND lesson_id IS NOT NULL AND standalone_slug IS NULL)
 OR (target_type='standalone' AND course_id IS NULL AND lesson_id IS NULL AND standalone_slug IS NOT NULL))
);
CREATE UNIQUE INDEX survey_assignment_course_stage ON survey_assignments(course_id,stage) WHERE target_type='course' AND stage IN ('before','after') AND archived_at IS NULL;
CREATE UNIQUE INDEX survey_assignment_lesson_stage ON survey_assignments(lesson_id,stage) WHERE target_type='lesson' AND stage IN ('before','after') AND archived_at IS NULL;
CREATE TABLE survey_migration_state (
 id integer PRIMARY KEY CHECK(id=1), mode varchar NOT NULL DEFAULT 'legacy' CHECK(mode IN ('legacy','independent')),
 checkpoint integer NOT NULL DEFAULT 0, rollback_allowed boolean NOT NULL DEFAULT true,
 default_questions jsonb NOT NULL, default_envelopes jsonb NOT NULL, epoch integer NOT NULL DEFAULT 0
);
CREATE TABLE survey_migration_evidence (
 response_id integer PRIMARY KEY REFERENCES survey_responses(id) ON DELETE RESTRICT,
 original_row jsonb NOT NULL, original_hash varchar NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE survey_migration_audit (
 id bigserial PRIMARY KEY, operation varchar NOT NULL, checkpoint integer NOT NULL, epoch integer NOT NULL,
 proof jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE survey_responses
 ADD COLUMN assignment_id integer REFERENCES survey_assignments(id) ON DELETE RESTRICT,
 ADD COLUMN revision_id integer REFERENCES survey_revisions(id) ON DELETE RESTRICT,
 ADD COLUMN definition_hash varchar, ADD COLUMN submitted_at timestamptz,
 ADD COLUMN status varchar CHECK(status IN ('submitted','skipped')),
 ADD COLUMN context_snapshot jsonb,
 ADD COLUMN legacy_course_stage boolean NOT NULL DEFAULT false,
 ALTER COLUMN course_id DROP NOT NULL;
ALTER TABLE survey_responses DROP CONSTRAINT survey_responses_user_id_users_id_fk;
ALTER TABLE survey_responses DROP CONSTRAINT survey_responses_course_id_courses_id_fk;
ALTER TABLE survey_responses ADD CONSTRAINT survey_responses_user_id_users_id_fk FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE survey_responses ADD CONSTRAINT survey_responses_course_id_courses_id_fk FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE RESTRICT;
-- Existing rows are exactly legacy rows at expansion. No original field changes.
UPDATE survey_responses SET legacy_course_stage=true;
-- Keep the unconditional old-writer conflict arbiter until fenced cutover.
CREATE UNIQUE INDEX survey_response_user_assignment ON survey_responses(user_id,assignment_id);
CREATE FUNCTION cms_survey_hash(value jsonb) RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT encode(sha256(convert_to(value::text,'UTF8')),'hex')
$$;
CREATE FUNCTION cms_survey_original(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT value - ARRAY['assignment_id','revision_id','definition_hash','submitted_at','status','context_snapshot','legacy_course_stage']
$$;
CREATE FUNCTION cms_survey_retain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') OR TG_TABLE_NAME IN ('survey_migration_evidence','survey_migration_audit') OR (TG_TABLE_NAME='survey_revisions' AND to_jsonb(OLD)->>'status'='published') THEN
  RAISE EXCEPTION 'Immutable survey evidence' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER survey_revisions_immutable BEFORE UPDATE OR DELETE ON survey_revisions FOR EACH ROW EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_evidence_immutable BEFORE UPDATE OR DELETE ON survey_migration_evidence FOR EACH ROW EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_audit_immutable BEFORE UPDATE OR DELETE ON survey_migration_audit FOR EACH ROW EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER surveys_retain BEFORE DELETE ON surveys FOR EACH ROW EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_assignments_retain BEFORE DELETE ON survey_assignments FOR EACH ROW EXECUTE FUNCTION cms_survey_retain();
CREATE FUNCTION cms_survey_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(724021,2);
 IF TG_OP='UPDATE' AND OLD.legacy_source IS NOT NULL AND
   (SELECT mode='independent' AND rollback_allowed FROM survey_migration_state WHERE id=1) AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD)
 THEN RAISE EXCEPTION 'Legacy assignment retained for mirrored rollback'; END IF;
 IF TG_OP='UPDATE' AND NEW.key IS DISTINCT FROM OLD.key THEN RAISE EXCEPTION 'Immutable assignment key'; END IF;
 IF NOT EXISTS(SELECT 1 FROM survey_revisions WHERE id=NEW.revision_id AND survey_id=NEW.survey_id AND status='published') THEN RAISE EXCEPTION 'Published revision required'; END IF;
 IF NEW.target_type='lesson' AND NOT EXISTS(SELECT 1 FROM lessons WHERE id=NEW.lesson_id AND course_id=NEW.course_id) THEN RAISE EXCEPTION 'Lesson course mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER survey_assignment_guard BEFORE INSERT OR UPDATE ON survey_assignments FOR EACH ROW EXECUTE FUNCTION cms_survey_assignment_guard();
CREATE FUNCTION cms_survey_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.slug IS DISTINCT FROM OLD.slug OR NEW.legacy_identity IS DISTINCT FROM OLD.legacy_identity THEN RAISE EXCEPTION 'Immutable survey slug'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER survey_identity_guard BEFORE UPDATE ON surveys FOR EACH ROW EXECUTE FUNCTION cms_survey_identity_guard();
CREATE FUNCTION cms_survey_valid_questions(raw jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE q jsonb; option jsonb; lo numeric; hi numeric; has_scale boolean := false;
BEGIN
 IF jsonb_typeof(raw) IS DISTINCT FROM 'array' OR jsonb_array_length(raw)<1 OR jsonb_array_length(raw)>20 THEN RETURN false; END IF;
 FOR q IN SELECT value FROM jsonb_array_elements(raw) LOOP
  IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR jsonb_typeof(q->'label') IS DISTINCT FROM 'string' OR length(btrim(q->>'label'))=0 OR length(q->>'label')>300 THEN RETURN false; END IF;
  IF q ? 'required' AND jsonb_typeof(q->'required') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
  IF q ? 'key' AND (jsonb_typeof(q->'key') IS DISTINCT FROM 'string' OR length(q->>'key')>80) THEN RETURN false; END IF;
  IF q->>'kind'='scale' THEN
   has_scale := true;
   IF jsonb_typeof(q->'low') IS DISTINCT FROM 'string' OR length(btrim(q->>'low'))=0 OR length(q->>'low')>80
    OR jsonb_typeof(q->'high') IS DISTINCT FROM 'string' OR length(btrim(q->>'high'))=0 OR length(q->>'high')>80 THEN RETURN false; END IF;
   IF (q ? 'min' AND jsonb_typeof(q->'min') IS DISTINCT FROM 'number') OR (q ? 'max' AND jsonb_typeof(q->'max') IS DISTINCT FROM 'number') THEN RETURN false; END IF;
   lo := COALESCE((q->>'min')::numeric,1); hi := COALESCE((q->>'max')::numeric,5);
   IF lo<>trunc(lo) OR hi<>trunc(hi) OR lo<0 OR hi>10 OR lo>=hi THEN RETURN false; END IF;
  ELSIF q->>'kind'='choice' THEN
   IF jsonb_typeof(q->'options') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
   IF jsonb_array_length(q->'options')<2 OR jsonb_array_length(q->'options')>30 THEN RETURN false; END IF;
   FOR option IN SELECT value FROM jsonb_array_elements(q->'options') LOOP
    IF jsonb_typeof(option) IS DISTINCT FROM 'string' OR length(btrim(option #>> '{}'))=0 OR length(option #>> '{}')>80 THEN RETURN false; END IF;
   END LOOP;
   IF (SELECT count(DISTINCT btrim(value)) FROM jsonb_array_elements_text(q->'options'))<>jsonb_array_length(q->'options') THEN RETURN false; END IF;
   IF q ? 'placeholder' AND (jsonb_typeof(q->'placeholder') IS DISTINCT FROM 'string' OR length(q->>'placeholder')>80) THEN RETURN false; END IF;
  ELSIF q->>'kind'='text' THEN
   IF q ? 'help' AND (jsonb_typeof(q->'help') IS DISTINCT FROM 'string' OR length(q->>'help')>300) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
 END LOOP;
 RETURN has_scale;
END $$;
CREATE FUNCTION cms_survey_revision_validate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q jsonb; ids integer;
BEGIN
 IF NOT cms_survey_valid_questions(NEW.raw_questions) OR NOT cms_survey_valid_questions(NEW.questions) THEN RAISE EXCEPTION 'Invalid survey question schema' USING ERRCODE='23514'; END IF;
 IF jsonb_array_length(NEW.raw_questions)<>jsonb_array_length(NEW.questions) THEN RAISE EXCEPTION 'Question snapshot mismatch'; END IF;
 FOR q IN SELECT value FROM jsonb_array_elements(NEW.questions) LOOP
  IF jsonb_typeof(q->'questionId') IS DISTINCT FROM 'string' OR length(q->>'questionId')=0 OR (q ? 'comparisonKey' AND jsonb_typeof(q->'comparisonKey') IS DISTINCT FROM 'string') THEN RAISE EXCEPTION 'Stable question identity required'; END IF;
 END LOOP;
 SELECT count(DISTINCT value->>'questionId') INTO ids FROM jsonb_array_elements(NEW.questions);
 IF ids<>jsonb_array_length(NEW.questions) THEN RAISE EXCEPTION 'Duplicate question identity'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cms_survey_revision_validate BEFORE INSERT OR UPDATE ON survey_revisions FOR EACH ROW EXECUTE FUNCTION cms_survey_revision_validate();

-- SQL helpers run inside the same fence as submissions. Historical wording stays unknown.
CREATE FUNCTION cms_survey_revision(sid integer, raw jsonb, envelope jsonb, provenance text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE rid integer; identity text; normalized jsonb;
BEGIN
 identity := sid::text || ':' || cms_survey_hash(jsonb_build_array(raw,envelope,provenance));
 SELECT id INTO rid FROM survey_revisions WHERE legacy_snapshot_key=identity;
 IF rid IS NOT NULL THEN RETURN rid; END IF;
 SELECT COALESCE(jsonb_agg(q || jsonb_build_object('questionId','legacy-' || cms_survey_hash(raw) || '-' || n::text)
   || CASE WHEN q ? 'key' THEN jsonb_build_object('comparisonKey',q->'key') ELSE '{}'::jsonb END ORDER BY n),'[]'::jsonb)
 INTO normalized FROM jsonb_array_elements(raw) WITH ORDINALITY AS x(q,n);
 INSERT INTO survey_revisions(survey_id,revision,status,title,intro,thanks,submit_label,questions,raw_questions,envelope_provenance,schema_hash,published_at,legacy_snapshot_key)
 VALUES(sid,(SELECT COALESCE(max(revision),0)+1 FROM survey_revisions WHERE survey_id=sid),'published',
 envelope->>'title',envelope->>'intro',envelope->>'thanks',envelope->>'submitLabel',normalized,raw,provenance,
 cms_survey_hash(jsonb_build_array(raw,envelope,provenance)),now(),identity) RETURNING id INTO rid;
 RETURN rid;
END $$;
CREATE OR REPLACE FUNCTION cms_survey_sync_course(cid integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c courses%ROWTYPE; st text; sid integer; rid integer; raw jsonb; env jsonb; source jsonb; embedded jsonb; fallback jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(724021,2);
 SELECT * INTO STRICT c FROM courses WHERE id=cid;
 SELECT jsonb_object_agg(key,value) INTO source FROM jsonb_each(to_jsonb(c)) WHERE key LIKE 'survey_%';
 FOREACH st IN ARRAY ARRAY['before','after'] LOOP
  -- Independent definitions are pinned. Provision only missing compatibility placements.
  IF (SELECT mode='independent' FROM survey_migration_state WHERE id=1) AND EXISTS(
   SELECT 1 FROM survey_assignments WHERE key='legacy-course-' || cid || '-' || st
  ) THEN CONTINUE; END IF;
  INSERT INTO surveys(slug,title,_status,legacy_identity) VALUES('legacy-course-' || cid || '-' || st,c.title,'published','legacy-course-' || cid || '-' || st) ON CONFLICT(slug) DO NOTHING;
  SELECT id INTO STRICT sid FROM surveys WHERE slug='legacy-course-' || cid || '-' || st AND legacy_identity=slug;
  SELECT r.questions INTO raw FROM survey_responses r JOIN users u ON u.id=r.user_id
   WHERE r.course_id=cid AND r.stage::text=st AND r.legacy_course_stage AND r.answers IS NOT NULL AND NOT r.preview AND NOT u.test_user ORDER BY r.id LIMIT 1;
  IF raw IS NULL THEN
   raw := CASE WHEN st='after' THEN COALESCE(NULLIF(c.survey_questions_after,'[]'::jsonb),c.survey_questions) ELSE c.survey_questions END;
  END IF;
  raw := COALESCE(raw,(SELECT default_questions FROM survey_migration_state WHERE id=1));
  env := jsonb_build_object('title',source->('survey_' || st || '_title'),'intro',source->('survey_' || st || '_intro'),
   'thanks',source->('survey_' || st || '_thanks'),'submitLabel',source->('survey_' || st || '_submit_label'));
  fallback := (SELECT default_envelopes->st FROM survey_migration_state WHERE id=1);
  SELECT jsonb_object_agg(key,COALESCE(NULLIF(btrim(value #>> '{}'),''),fallback->>key)) INTO env FROM jsonb_each(env);
  embedded := COALESCE(CASE WHEN st='after' THEN COALESCE(NULLIF(c.survey_questions_after,'[]'::jsonb),c.survey_questions) ELSE c.survey_questions END,
   (SELECT default_questions FROM survey_migration_state WHERE id=1));
  PERFORM cms_survey_revision(sid,embedded,env,'current-embedded-envelope');
  rid := cms_survey_revision(sid,raw,env,'current-legacy-envelope');
  UPDATE surveys SET current_revision_id=rid WHERE id=sid;
  INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,stage,enabled,required,legacy_source)
  VALUES('legacy-course-' || cid || '-' || st,sid,rid,'course',cid,st,
   COALESCE(CASE WHEN st='before' THEN c.survey_enabled ELSE c.survey_closing_enabled END,false),COALESCE(c.survey_required,true),source)
  ON CONFLICT(key) DO UPDATE SET revision_id=excluded.revision_id,enabled=excluded.enabled,required=excluded.required,legacy_source=excluded.legacy_source
   WHERE survey_assignments.survey_id=excluded.survey_id AND survey_assignments.target_type='course' AND survey_assignments.course_id=excluded.course_id AND survey_assignments.stage=excluded.stage;
  IF NOT FOUND THEN RAISE EXCEPTION 'Legacy assignment identity collision'; END IF;
 END LOOP;
END $$;
-- The statement fence serializes INSERT with cutover; AFTER INSERT sees all
-- course defaults and provisions both stages in the same course transaction.
CREATE OR REPLACE FUNCTION cms_survey_provision_course() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT mode='independent' FROM survey_migration_state WHERE id=1) THEN
  PERFORM cms_survey_sync_course(NEW.id);
 END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='courses'::regclass AND tgname='cms_survey_provision_course') THEN
  CREATE TRIGGER cms_survey_provision_course AFTER INSERT ON courses FOR EACH ROW EXECUTE FUNCTION cms_survey_provision_course();
 END IF;
END $$;
CREATE FUNCTION cms_survey_response_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a survey_assignments%ROWTYPE; r survey_revisions%ROWTYPE; original jsonb; rid integer;
BEGIN
 PERFORM pg_advisory_xact_lock(724021,2);
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Retained survey response'; END IF;
 IF TG_OP='UPDATE' THEN
  IF cms_survey_original(to_jsonb(NEW)) IS DISTINCT FROM cms_survey_original(to_jsonb(OLD)) THEN RAISE EXCEPTION 'Immutable original response'; END IF;
  IF OLD.assignment_id IS NOT NULL AND to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN RAISE EXCEPTION 'Immutable response evidence'; END IF;
  IF NEW.assignment_id IS NULL THEN
   IF (SELECT epoch>0 FROM survey_migration_state WHERE id=1) THEN RAISE EXCEPTION 'Response references required'; END IF;
   RETURN NEW;
  END IF;
  SELECT * INTO STRICT a FROM survey_assignments WHERE id=NEW.assignment_id;
  SELECT * INTO STRICT r FROM survey_revisions WHERE id=NEW.revision_id;
  IF a.survey_id<>r.survey_id OR r.status<>'published' OR NEW.definition_hash IS DISTINCT FROM r.schema_hash
    OR NEW.questions IS DISTINCT FROM r.raw_questions OR NEW.course_id IS DISTINCT FROM a.course_id OR NEW.stage::text<>a.stage
    OR NEW.status IS DISTINCT FROM (CASE WHEN NEW.answers IS NULL THEN 'skipped' ELSE 'submitted' END)
    OR NEW.submitted_at IS DISTINCT FROM (CASE WHEN NEW.answers IS NULL THEN NULL ELSE NEW.created_at END)
    OR NEW.context_snapshot IS NULL THEN RAISE EXCEPTION 'Invalid backfill evidence'; END IF;
  RETURN NEW;
 END IF;
 -- Before the first switch every unreferenced insert is the old course service
 -- protocol (not placement inference). Generic assignment writes are fenced out.
 IF (SELECT epoch=0 FROM survey_migration_state WHERE id=1) THEN
  IF NOT NEW.legacy_course_stage AND NEW.assignment_id IS NOT NULL THEN
   RAISE EXCEPTION 'Assignment responses require successful cutover';
  END IF;
  IF NEW.assignment_id IS NULL THEN
   IF NEW.course_id IS NULL OR NEW.stage::text NOT IN ('before','after') THEN
    RAISE EXCEPTION 'Invalid old course service response';
   END IF;
   NEW.legacy_course_stage := true;
  END IF;
 END IF;
 -- After cutover only the explicit compatibility service sets legacy provenance.
 IF NEW.legacy_course_stage THEN
  PERFORM cms_survey_sync_course(NEW.course_id);
  SELECT * INTO STRICT a FROM survey_assignments WHERE key='legacy-course-' || NEW.course_id || '-' || NEW.stage::text;
  SELECT * INTO STRICT r FROM survey_revisions WHERE id=a.revision_id;
  IF r.raw_questions IS DISTINCT FROM NEW.questions THEN
   rid := cms_survey_revision(a.survey_id,NEW.questions,'{}'::jsonb,'unknown-historical-envelope');
  ELSE rid := r.id; END IF;
  NEW.assignment_id := a.id; NEW.revision_id := rid;
 ELSIF NEW.assignment_id IS NULL THEN
  IF (SELECT epoch>0 FROM survey_migration_state WHERE id=1) THEN RAISE EXCEPTION 'Response references required'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO STRICT a FROM survey_assignments WHERE id=NEW.assignment_id;
 SELECT * INTO STRICT r FROM survey_revisions WHERE id=NEW.revision_id;
 IF r.survey_id<>a.survey_id OR r.status<>'published' OR r.raw_questions IS DISTINCT FROM NEW.questions
 OR NEW.course_id IS DISTINCT FROM a.course_id OR NEW.stage::text<>a.stage
 OR (NOT NEW.legacy_course_stage AND NEW.revision_id<>a.revision_id)
 OR (NEW.legacy_course_stage AND (a.target_type<>'course' OR a.key<>'legacy-course-' || NEW.course_id || '-' || NEW.stage::text))
 THEN RAISE EXCEPTION 'Response definition mismatch'; END IF;
 NEW.definition_hash := r.schema_hash;
 NEW.status := CASE WHEN NEW.answers IS NULL THEN 'skipped' ELSE 'submitted' END;
 NEW.submitted_at := CASE WHEN NEW.answers IS NULL THEN NULL ELSE NEW.created_at END;
 NEW.context_snapshot := jsonb_build_object('course',NEW.course_id,'lesson',a.lesson_id,'stage',NEW.stage,'targetType',a.target_type,'legacyCourseStage',NEW.legacy_course_stage);
 RETURN NEW;
END $$;
CREATE TRIGGER survey_response_guard BEFORE INSERT OR UPDATE OR DELETE ON survey_responses FOR EACH ROW EXECUTE FUNCTION cms_survey_response_guard();
CREATE FUNCTION cms_survey_course_readonly() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior jsonb; incoming jsonb;
BEGIN
 SELECT jsonb_object_agg(key,value) INTO prior FROM jsonb_each(to_jsonb(OLD)) WHERE key LIKE 'survey_%';
 SELECT jsonb_object_agg(key,value) INTO incoming FROM jsonb_each(to_jsonb(NEW)) WHERE key LIKE 'survey_%';
 IF incoming IS DISTINCT FROM prior AND (SELECT mode='independent' FROM survey_migration_state WHERE id=1) THEN RAISE EXCEPTION 'Embedded surveys are read-only after cutover'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER cms_survey_course_readonly BEFORE UPDATE ON courses FOR EACH ROW EXECUTE FUNCTION cms_survey_course_readonly();

CREATE FUNCTION cms_survey_record_response() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO survey_migration_evidence(response_id,original_row,original_hash)
 VALUES(NEW.id,cms_survey_original(to_jsonb(NEW)),cms_survey_hash(cms_survey_original(to_jsonb(NEW))));
 RETURN NEW;
END $$;
CREATE TRIGGER cms_survey_record_response AFTER INSERT ON survey_responses FOR EACH ROW EXECUTE FUNCTION cms_survey_record_response();
CREATE TRIGGER surveys_no_truncate BEFORE TRUNCATE ON surveys FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_revisions_no_truncate BEFORE TRUNCATE ON survey_revisions FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_assignments_no_truncate BEFORE TRUNCATE ON survey_assignments FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_responses_no_truncate BEFORE TRUNCATE ON survey_responses FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_migration_evidence_no_truncate BEFORE TRUNCATE ON survey_migration_evidence FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_retain();
CREATE TRIGGER survey_migration_audit_no_truncate BEFORE TRUNCATE ON survey_migration_audit FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_retain();

CREATE FUNCTION cms_survey_course_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_advisory_xact_lock(724021,2); RETURN NULL; END $$;
CREATE TRIGGER cms_survey_course_fence BEFORE UPDATE OR INSERT ON courses FOR EACH STATEMENT EXECUTE FUNCTION cms_survey_course_fence();

CREATE TABLE IF NOT EXISTS _surveys_v (
 id serial PRIMARY KEY,parent_id integer REFERENCES surveys(id) ON DELETE RESTRICT,
 version_slug varchar,version_title varchar,version_archived_at timestamptz,version_archived_by_id integer REFERENCES users(id) ON DELETE RESTRICT,
 version_archive_reason varchar,version_current_revision_id integer REFERENCES survey_revisions(id) ON DELETE RESTRICT,version_legacy_identity varchar,
 version_updated_at timestamptz,version_created_at timestamptz,version__status enum__surveys_v_version_status DEFAULT 'draft',
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),latest boolean
);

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
        WHERE sr.legacy_course_stage AND sr.course_id = OLD.id AND sr.answers IS NOT NULL AND NOT u.test_user AND NOT sr.preview
      )
    THEN
      RAISE EXCEPTION 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.'
        USING ERRCODE = '23514', CONSTRAINT = 'courses_survey_response_lock';
    END IF;
    RETURN NEW;
  END;
  $$;

DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='courses'::regclass AND tgname='courses_survey_response_lock') THEN
 CREATE TRIGGER courses_survey_response_lock BEFORE UPDATE OF survey_questions,survey_questions_after,survey_enabled,survey_closing_enabled,
 survey_before_title,survey_before_intro,survey_before_thanks,survey_before_submit_label,
 survey_after_title,survey_after_intro,survey_after_thanks,survey_after_submit_label ON courses
 FOR EACH ROW EXECUTE FUNCTION public.lock_course_survey_after_response();
 END IF;
END $$;
