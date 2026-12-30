import type {PostgresSchemaHook} from '@payloadcms/drizzle/postgres'
import {sql} from 'drizzle-orm'
import {pgTable, serial, integer, text, uniqueIndex, unique, check, foreignKey} from 'drizzle-orm/pg-core'

/** Separate from course-wide portal access: the same learner can return in another cohort. */
export const cohortBindingTables = {
  email_cohort_enrollments: pgTable('email_cohort_enrollments', {
    id: serial().primaryKey(),
    enrollmentId: integer('enrollment_id').notNull(), cohortId: integer('cohort_id').notNull(),
    courseId: integer('course_id').notNull(), userId: integer('user_id').notNull(),
  }, t => [unique('email_cohort_member_pair').on(t.enrollmentId,t.cohortId),
    unique('email_cohort_member_identity').on(t.enrollmentId, t.cohortId, t.courseId, t.userId)]),
  email_cohort_templates: pgTable('email_cohort_templates', {
    templateId: integer('template_id').primaryKey(), cohortId: integer('cohort_id').notNull(),
    courseId: integer('course_id').notNull(), logicalKey: text('logical_key').notNull(),
    templateKey: text('template_key').notNull(),
  }, t => [uniqueIndex('email_cohort_template_key').on(t.cohortId, t.logicalKey),
    unique('email_cohort_template_identity').on(t.templateId, t.cohortId, t.courseId)]),
  email_cohort_sends: pgTable('email_cohort_sends', {
    sendId: integer('send_id').primaryKey(), templateId: integer('template_id').notNull(),
    enrollmentId: integer('enrollment_id').notNull(), cohortId: integer('cohort_id').notNull(),
    courseId: integer('course_id').notNull(), userId: integer('user_id').notNull(),
  }, () => ({})),
}

/** Payload pushes this schema before onInit. SQL-only CREATE TABLE constraints are insufficient. */
export const extendCohortBindingSchema: PostgresSchemaHook = ({schema,extendTable}) => {
  const tables=schema.tables
  extendTable({table:tables.enrollments,extraConfig:t=>({identity:unique('email_enrollment_identity').on(t.id,t.course,t.user)})})
  extendTable({table:tables.course_emails,extraConfig:t=>({identity:unique('email_template_identity').on(t.id,t.course,t.key)})})
  extendTable({table:tables.email_sends,extraConfig:t=>({identity:unique('email_send_identity').on(t.id,t.courseEmail,t.user,t.course)})})
  extendTable({table:tables.email_cohort_enrollments,extraConfig:t=>({
    enrollment:foreignKey({name:'email_member_enrollment',columns:[t.enrollmentId,t.courseId,t.userId],foreignColumns:[tables.enrollments.id,tables.enrollments.course,tables.enrollments.user]}).onDelete('restrict'),
    cohort:foreignKey({name:'email_member_cohort',columns:[t.cohortId,t.courseId],foreignColumns:[tables.course_cohorts.id,tables.course_cohorts.course]}).onDelete('restrict'),
  })})
  extendTable({table:tables.email_cohort_templates,extraConfig:t=>({
    logicalKey:check('email_template_logical_key',sql`${t.logicalKey} ~ '^[a-z][a-z0-9-]{0,29}$'`),
    physicalKey:check('email_template_qualified_key',sql`${t.templateKey}='cohort-' || ${t.cohortId}::text || '-' || ${t.logicalKey}`),
    record:foreignKey({name:'email_template_record',columns:[t.templateId,t.courseId,t.templateKey],foreignColumns:[tables.course_emails.id,tables.course_emails.course,tables.course_emails.key]}).onDelete('restrict'),
    cohort:foreignKey({name:'email_template_cohort',columns:[t.cohortId,t.courseId],foreignColumns:[tables.course_cohorts.id,tables.course_cohorts.course]}).onDelete('restrict'),
  })})
  extendTable({table:tables.email_cohort_sends,extraConfig:t=>({
    record:foreignKey({name:'email_send_record',columns:[t.sendId,t.templateId,t.courseId,t.userId],foreignColumns:[tables.email_sends.id,tables.email_sends.courseEmail,tables.email_sends.course,tables.email_sends.user]}).onDelete('restrict'),
    member:foreignKey({name:'email_send_member',columns:[t.enrollmentId,t.cohortId,t.courseId,t.userId],foreignColumns:[tables.email_cohort_enrollments.enrollmentId,tables.email_cohort_enrollments.cohortId,tables.email_cohort_enrollments.courseId,tables.email_cohort_enrollments.userId]}).onDelete('restrict'),
    template:foreignKey({name:'email_send_template',columns:[t.templateId,t.cohortId,t.courseId],foreignColumns:[tables.email_cohort_templates.templateId,tables.email_cohort_templates.cohortId,tables.email_cohort_templates.courseId]}).onDelete('restrict'),
  })})
  return schema
}

/** Physical keys preserve the existing course/key unique index and legacy seed ON CONFLICT. */
export function cohortTemplateKey(cohortId: number, logicalKey: string): string {
  if (!Number.isSafeInteger(cohortId) || cohortId < 1 || cohortId > 2147483647
    || !/^[a-z][a-z0-9-]{0,29}$/.test(logicalKey)) throw new Error('Invalid cohort template identity')
  return `cohort-${cohortId}-${logicalKey}`
}

// Additive: no backfill, approvals, cutoff, template copying or send/retry mutation.
// Identities are retained even if an enrollment is revoked; revocation remains a delivery gate.
export const cohortBindingsSQL = `
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('enrollments','email_enrollment_identity','UNIQUE(id,course_id,user_id)'),
 ('course_emails','email_template_identity','UNIQUE(id,course_id,key)'),
 ('email_sends','email_send_identity','UNIQUE(id,course_email_id,user_id,course_id)')
 ) AS v(tab,name,definition) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=item.tab::regclass AND conname=item.name) THEN
   EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',item.tab,item.name,item.definition);
  END IF;
 END LOOP;
END $$;
CREATE TABLE IF NOT EXISTS email_cohort_enrollments (
 id serial PRIMARY KEY, enrollment_id integer NOT NULL, cohort_id integer NOT NULL, course_id integer NOT NULL, user_id integer NOT NULL,
 CONSTRAINT email_cohort_member_pair UNIQUE(enrollment_id,cohort_id),
 CONSTRAINT email_member_enrollment FOREIGN KEY(enrollment_id,course_id,user_id) REFERENCES enrollments(id,course_id,user_id) ON DELETE RESTRICT,
 CONSTRAINT email_member_cohort FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT
);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='email_cohort_enrollments'::regclass AND conname='email_cohort_member_identity') THEN
  ALTER TABLE email_cohort_enrollments ADD CONSTRAINT email_cohort_member_identity UNIQUE(enrollment_id,cohort_id,course_id,user_id);
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS email_cohort_templates (
 template_id integer PRIMARY KEY, cohort_id integer NOT NULL, course_id integer NOT NULL,
 logical_key text NOT NULL, template_key text NOT NULL,
 CONSTRAINT email_template_logical_key CHECK(logical_key ~ '^[a-z][a-z0-9-]{0,29}$'),
 CONSTRAINT email_template_qualified_key CHECK(template_key='cohort-' || cohort_id::text || '-' || logical_key),
 CONSTRAINT email_template_record FOREIGN KEY(template_id,course_id,template_key) REFERENCES course_emails(id,course_id,key) ON DELETE RESTRICT,
 CONSTRAINT email_template_cohort FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS email_cohort_template_key ON email_cohort_templates(cohort_id,logical_key);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='email_cohort_templates'::regclass AND conname='email_cohort_template_identity') THEN
  ALTER TABLE email_cohort_templates ADD CONSTRAINT email_cohort_template_identity UNIQUE(template_id,cohort_id,course_id);
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS email_cohort_sends (
 send_id integer PRIMARY KEY, template_id integer NOT NULL, enrollment_id integer NOT NULL,
 cohort_id integer NOT NULL, course_id integer NOT NULL, user_id integer NOT NULL,
 CONSTRAINT email_send_record FOREIGN KEY(send_id,template_id,course_id,user_id) REFERENCES email_sends(id,course_email_id,course_id,user_id) ON DELETE RESTRICT,
 CONSTRAINT email_send_member FOREIGN KEY(enrollment_id,cohort_id,course_id,user_id) REFERENCES email_cohort_enrollments(enrollment_id,cohort_id,course_id,user_id) ON DELETE RESTRICT,
 CONSTRAINT email_send_template FOREIGN KEY(template_id,cohort_id,course_id) REFERENCES email_cohort_templates(template_id,cohort_id,course_id) ON DELETE RESTRICT
);
-- Reconcile tables already created by Payload push (including an incomplete prior local startup).
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('email_cohort_enrollments','email_member_enrollment','FOREIGN KEY(enrollment_id,course_id,user_id) REFERENCES enrollments(id,course_id,user_id) ON DELETE RESTRICT'),
 ('email_cohort_enrollments','email_member_cohort','FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT'),
 ('email_cohort_templates','email_template_logical_key', 'CHECK(logical_key ~ ''^[a-z][a-z0-9-]{0,29}$'')'),
 ('email_cohort_templates','email_template_qualified_key', 'CHECK(template_key=''cohort-'' || cohort_id::text || ''-'' || logical_key)'),
 ('email_cohort_templates','email_template_record','FOREIGN KEY(template_id,course_id,template_key) REFERENCES course_emails(id,course_id,key) ON DELETE RESTRICT'),
 ('email_cohort_templates','email_template_cohort','FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT'),
 ('email_cohort_sends','email_send_record','FOREIGN KEY(send_id,template_id,course_id,user_id) REFERENCES email_sends(id,course_email_id,course_id,user_id) ON DELETE RESTRICT'),
 ('email_cohort_sends','email_send_member','FOREIGN KEY(enrollment_id,cohort_id,course_id,user_id) REFERENCES email_cohort_enrollments(enrollment_id,cohort_id,course_id,user_id) ON DELETE RESTRICT'),
 ('email_cohort_sends','email_send_template','FOREIGN KEY(template_id,cohort_id,course_id) REFERENCES email_cohort_templates(template_id,cohort_id,course_id) ON DELETE RESTRICT')
 ) AS v(tab,name,definition) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=item.tab::regclass AND conname=item.name) THEN
   EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',item.tab,item.name,item.definition);
  END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION retain_email_cohort_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Email cohort bindings are immutable and retained';
END $$;
DO $$ DECLARE tab text; item record; BEGIN
 FOREACH tab IN ARRAY ARRAY['email_cohort_enrollments','email_cohort_templates','email_cohort_sends'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=tab::regclass AND tgname='retain_email_binding') THEN
   EXECUTE format('CREATE TRIGGER retain_email_binding BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION retain_email_cohort_binding()',tab);
   EXECUTE format('CREATE TRIGGER retain_email_binding_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION retain_email_cohort_binding()',tab);
  END IF;
  -- Match existing readiness evidence: inherit SELECT only, never runtime mutation grants.
  REVOKE ALL ON FUNCTION retain_email_cohort_binding() FROM PUBLIC;
  FOR item IN SELECT DISTINCT r.rolname FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
   WHERE c.oid='course_cohorts'::regclass AND a.grantee<>c.relowner AND a.privilege_type='SELECT' LOOP
   EXECUTE format('GRANT SELECT ON %I TO %I',tab,item.rolname);
  END LOOP;
 END LOOP;
END $$;
`
