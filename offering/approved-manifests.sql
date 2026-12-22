-- One attributable reviewed manifest per course; no application CRUD surface.
CREATE TABLE IF NOT EXISTS offering_approved_manifests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 course_id integer NOT NULL CONSTRAINT offering_approved_manifests_course_id_unique UNIQUE REFERENCES courses(id) ON DELETE RESTRICT,
 manifest jsonb NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION offering_approved_manifest_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Reviewed offering evidence is retained and immutable' USING ERRCODE='23514'; END $$;
DROP TRIGGER IF EXISTS offering_approved_manifest_guard ON offering_approved_manifests;
CREATE TRIGGER offering_approved_manifest_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON offering_approved_manifests
 FOR EACH STATEMENT EXECUTE FUNCTION offering_approved_manifest_immutable();
