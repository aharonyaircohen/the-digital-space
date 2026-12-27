CREATE FUNCTION cms_survey_sync_course(cid integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c courses%ROWTYPE; st text; sid integer; rid integer; raw jsonb; env jsonb; source jsonb; embedded jsonb; fallback jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(724021,2);
 IF (SELECT mode='independent' FROM survey_migration_state WHERE id=1) THEN RETURN; END IF;
 SELECT * INTO STRICT c FROM courses WHERE id=cid;
 SELECT jsonb_object_agg(key,value) INTO source FROM jsonb_each(to_jsonb(c)) WHERE key LIKE 'survey_%';
 FOREACH st IN ARRAY ARRAY['before','after'] LOOP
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
