-- Forward-only evidence. No foreign key: snapshots outlive the source records.
CREATE TABLE IF NOT EXISTS course_release_backups (
 release_key text PRIMARY KEY,
 course_snapshot jsonb NOT NULL,
 lesson_snapshots jsonb NOT NULL CHECK (jsonb_typeof(lesson_snapshots) = 'array'),
 created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON course_release_backups FROM PUBLIC;
CREATE OR REPLACE FUNCTION retain_course_release_backup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Course release backup is append-only';
END $$;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='course_release_backups'::regclass AND tgname='retain_course_release_backup') THEN
 CREATE TRIGGER retain_course_release_backup BEFORE UPDATE OR DELETE ON course_release_backups FOR EACH ROW EXECUTE FUNCTION retain_course_release_backup();
 CREATE TRIGGER retain_course_release_backup_truncate BEFORE TRUNCATE ON course_release_backups FOR EACH STATEMENT EXECUTE FUNCTION retain_course_release_backup();
 END IF;
END $$;
