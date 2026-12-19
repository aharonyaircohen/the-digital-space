DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_assignment_shape') THEN
 ALTER TABLE survey_assignments ADD CONSTRAINT survey_assignment_shape CHECK(
 (target_type='course' AND course_id IS NOT NULL AND lesson_id IS NULL AND standalone_slug IS NULL) OR
 (target_type='lesson' AND course_id IS NOT NULL AND lesson_id IS NOT NULL AND standalone_slug IS NULL) OR
 (target_type='standalone' AND course_id IS NULL AND lesson_id IS NULL AND standalone_slug IS NOT NULL));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_assignment_stage') THEN
 ALTER TABLE survey_assignments ADD CONSTRAINT survey_assignment_stage CHECK(stage IN ('before','after','custom'));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_assignment_audience') THEN
 ALTER TABLE survey_assignments ADD CONSTRAINT survey_assignment_audience CHECK(audience IN ('enrolled','authenticated'));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_assignment_window') THEN
 ALTER TABLE survey_assignments ADD CONSTRAINT survey_assignment_window CHECK(opens_at IS NULL OR closes_at IS NULL OR opens_at<closes_at);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_assignment_revision_survey') THEN
 ALTER TABLE survey_assignments ADD CONSTRAINT survey_assignment_revision_survey FOREIGN KEY(revision_id,survey_id) REFERENCES survey_revisions(id,survey_id) ON DELETE RESTRICT;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_current_revision_survey') THEN
 ALTER TABLE surveys ADD CONSTRAINT survey_current_revision_survey FOREIGN KEY(current_revision_id,id) REFERENCES survey_revisions(id,survey_id) ON DELETE RESTRICT;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_revision_number_positive') THEN
 ALTER TABLE survey_revisions ADD CONSTRAINT survey_revision_number_positive CHECK(revision>=1 AND revision=trunc(revision));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_revision_status') THEN
 ALTER TABLE survey_revisions ADD CONSTRAINT survey_revision_status CHECK(status IN ('draft','published'));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='survey_evidence_response_fk') THEN
 ALTER TABLE survey_migration_evidence ADD CONSTRAINT survey_evidence_response_fk FOREIGN KEY(response_id) REFERENCES survey_responses(id) ON DELETE RESTRICT;
 END IF;
END $$;
