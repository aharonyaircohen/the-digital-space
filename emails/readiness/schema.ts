import {pgTable, serial, integer, timestamp, uniqueIndex} from 'drizzle-orm/pg-core'
import {sql} from 'drizzle-orm'

// Internal evidence, deliberately absent from Payload collections and writable APIs.
export const readinessTables = {
  cohort_email_readiness: pgTable('cohort_email_readiness', {
    id: serial().primaryKey(),
    cohortId: integer('cohort_id').notNull(),
    courseId: integer('course_id').notNull(),
    approvedById: integer('approved_by_id').notNull(),
    approvedAt: timestamp('approved_at', {withTimezone: true}).notNull(),
    approvedStartsAt: timestamp('approved_starts_at', {withTimezone: true}).notNull(),
    invalidatedAt: timestamp('invalidated_at', {withTimezone: true}),
  }, table => [uniqueIndex('cohort_email_readiness_active').on(table.cohortId).where(sql`${table.invalidatedAt} IS NULL`)]),
}

// No seed, approval, recipient, template or delivery mutation.
export const readinessSchemaSQL = `
CREATE TABLE IF NOT EXISTS cohort_email_readiness (
 id serial PRIMARY KEY,
 cohort_id integer NOT NULL,
 course_id integer NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
 approved_by_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 approved_at timestamptz NOT NULL,
 approved_starts_at timestamptz NOT NULL,
 invalidated_at timestamptz,
 CONSTRAINT readiness_cohort_course FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS cohort_email_readiness_active ON cohort_email_readiness(cohort_id) WHERE invalidated_at IS NULL;
CREATE OR REPLACE FUNCTION cohort_email_readiness_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Email readiness evidence retained'; END IF;
 PERFORM pg_advisory_xact_lock(2026123015,NEW.course_id);
 IF TG_OP='UPDATE' THEN
  IF OLD.invalidated_at IS NOT NULL OR NEW.invalidated_at IS NULL OR
   (to_jsonb(NEW)-'invalidated_at') IS DISTINCT FROM (to_jsonb(OLD)-'invalidated_at') THEN
   RAISE EXCEPTION 'Immutable email readiness evidence';
  END IF;
 ELSE
  IF NEW.invalidated_at IS NOT NULL OR NEW.approved_at > clock_timestamp() OR NOT EXISTS (
   SELECT 1 FROM courses c JOIN course_cohorts h ON h.course_id=c.id
   JOIN users u ON u.id=NEW.approved_by_id AND u.role='admin' AND NOT u.disabled
   WHERE c.id=NEW.course_id AND c.slug='masa-banishima' AND h.id=NEW.cohort_id
    AND h.starts_at=NEW.approved_starts_at AND c.schedule_starts_at=h.starts_at
  ) THEN RAISE EXCEPTION 'Masa readiness requires an active admin and matching dates'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='cohort_email_readiness'::regclass AND tgname='readiness_guard') THEN
  CREATE TRIGGER readiness_guard BEFORE INSERT OR UPDATE OR DELETE ON cohort_email_readiness FOR EACH ROW EXECUTE FUNCTION cohort_email_readiness_guard();
  CREATE TRIGGER readiness_no_truncate BEFORE TRUNCATE ON cohort_email_readiness FOR EACH STATEMENT EXECUTE FUNCTION cohort_email_readiness_guard();
 END IF;
END $$;
-- Only these triggers can invalidate evidence with the restricted runtime role.
-- Qualified objects and a fixed search_path avoid SECURITY DEFINER name capture.
CREATE OR REPLACE FUNCTION invalidate_cohort_email_readiness() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_TABLE_NAME='courses' THEN
  PERFORM pg_catalog.pg_advisory_xact_lock(2026123015,OLD.id);
  IF NEW.schedule_starts_at IS DISTINCT FROM OLD.schedule_starts_at OR NEW.slug IS DISTINCT FROM OLD.slug THEN
   UPDATE public.cohort_email_readiness SET invalidated_at=clock_timestamp() WHERE course_id=OLD.id AND invalidated_at IS NULL;
  END IF;
 ELSE
  PERFORM pg_catalog.pg_advisory_xact_lock(2026123015,OLD.course_id);
  IF NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.course_id IS DISTINCT FROM OLD.course_id THEN
   UPDATE public.cohort_email_readiness SET invalidated_at=clock_timestamp() WHERE cohort_id=OLD.id AND invalidated_at IS NULL;
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION invalidate_cohort_email_readiness() FROM PUBLIC;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='courses'::regclass AND tgname='invalidate_email_readiness') THEN
  CREATE TRIGGER invalidate_email_readiness AFTER UPDATE OF schedule_starts_at,slug ON courses FOR EACH ROW EXECUTE FUNCTION invalidate_cohort_email_readiness();
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='course_cohorts'::regclass AND tgname='invalidate_email_readiness') THEN
  CREATE TRIGGER invalidate_email_readiness AFTER UPDATE OF starts_at,course_id ON course_cohorts FOR EACH ROW EXECUTE FUNCTION invalidate_cohort_email_readiness();
 END IF;
END $$;
-- Inherit SELECT only. Runtime cannot approve, revoke, rewrite or erase evidence.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
 WHERE c.oid='course_cohorts'::regclass AND a.grantee<>c.relowner AND a.privilege_type='SELECT' LOOP
  EXECUTE format('GRANT SELECT ON cohort_email_readiness TO %I',item.rolname);
 END LOOP;
END $$;
`
