-- Additive, no legacy evidence is imported or changed.
CREATE TABLE IF NOT EXISTS course_registration_policies (
 id serial PRIMARY KEY, course_id integer NOT NULL UNIQUE REFERENCES courses(id) ON DELETE RESTRICT,
 mode varchar NOT NULL DEFAULT 'closed', revision numeric NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS course_waitlist_configurations (
 id serial PRIMARY KEY, course_id integer NOT NULL UNIQUE REFERENCES courses(id) ON DELETE RESTRICT,
 headline varchar NOT NULL, short_description varchar NOT NULL, estimated_price_label varchar, confirmation_message varchar NOT NULL,
 cohort_label varchar, wording_version varchar NOT NULL, revision numeric NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS course_cohorts (
 id serial PRIMARY KEY, course_id integer NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
 delivery_type varchar NOT NULL DEFAULT 'recorded',key varchar NOT NULL,label varchar NOT NULL,starts_at timestamptz,time_zone varchar NOT NULL DEFAULT 'Asia/Jerusalem',mode varchar,
 revision numeric NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS course_waitlist_entries (
 id serial PRIMARY KEY,course_id integer NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
 cohort_id integer REFERENCES course_cohorts(id) ON DELETE RESTRICT,
 full_name varchar NOT NULL,email_normalized varchar,phone_normalized varchar,status varchar NOT NULL DEFAULT 'waiting',first_source varchar NOT NULL,
 utm_source varchar,utm_medium varchar,utm_campaign varchar,utm_term varchar,utm_content varchar,referrer_origin varchar,
 requested_at timestamptz NOT NULL,notified_at timestamptz,converted_at timestamptz,unsubscribed_at timestamptz,status_changed_at timestamptz NOT NULL,
 revision numeric NOT NULL DEFAULT 1,request_wording_version varchar NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS course_waitlist_status_events (
 id serial PRIMARY KEY,entry_id integer NOT NULL REFERENCES course_waitlist_entries(id) ON DELETE RESTRICT,
 from_status varchar,to_status varchar NOT NULL,reason varchar NOT NULL,actor_id integer REFERENCES users(id) ON DELETE RESTRICT,
 service_actor varchar,occurred_at timestamptz NOT NULL,enrollment_id integer REFERENCES enrollments(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS waitlist_rate_buckets (
 id varchar PRIMARY KEY,count integer NOT NULL DEFAULT 0,expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS waitlist_command_audit (
 id bigserial PRIMARY KEY,course_id integer REFERENCES courses(id) ON DELETE RESTRICT,
 actor_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,kind text NOT NULL,details jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
-- Constraints replay after Payload's local schema push as well as migrations.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('waitlist_command_audit','waitlist_audit_course','FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE RESTRICT'),
 ('waitlist_command_audit','waitlist_audit_actor','FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT'),
 ('waitlist_rate_buckets','waitlist_rate_count','CHECK(count>=0)'),
 ('course_cohorts','waitlist_cohort_presentation','CHECK(length(trim(label)) BETWEEN 1 AND 100 AND key ~ ''^[a-z0-9]+(-[a-z0-9]+)*$'')'),
 ('course_waitlist_status_events','waitlist_event_reason','CHECK(reason IN (''course_request'',''approved_notification'',''verified_enrollment'',''verified_unsubscribe'',''verified_renewal''))'),
 ('course_waitlist_entries','waitlist_entry_wording','CHECK(length(trim(request_wording_version)) BETWEEN 1 AND 80)'),
 ('course_waitlist_entries','waitlist_entry_attribution','CHECK((utm_source IS NULL OR length(utm_source)<=200) AND (utm_medium IS NULL OR length(utm_medium)<=200) AND (utm_campaign IS NULL OR length(utm_campaign)<=200) AND (utm_term IS NULL OR length(utm_term)<=200) AND (utm_content IS NULL OR length(utm_content)<=200) AND (referrer_origin IS NULL OR length(referrer_origin)<=255))'),
 ('course_registration_policies','waitlist_policy_mode','CHECK(mode IN (''waitlist'',''open'',''closed''))'),
 ('course_registration_policies','waitlist_policy_revision','CHECK(revision>=1 AND revision=trunc(revision))'),
 ('course_waitlist_configurations','waitlist_config_revision','CHECK(revision>=1 AND revision=trunc(revision))'),
 ('course_waitlist_configurations','waitlist_config_copy','CHECK(length(trim(headline)) BETWEEN 0 AND 140 AND length(trim(short_description)) BETWEEN 1 AND 500 AND length(trim(confirmation_message)) BETWEEN 1 AND 300 AND length(trim(wording_version)) BETWEEN 1 AND 80 AND (estimated_price_label IS NULL OR length(trim(estimated_price_label)) BETWEEN 1 AND 120) AND (cohort_label IS NULL OR length(trim(cohort_label)) BETWEEN 1 AND 100))'),
 ('course_cohorts','waitlist_cohort_key','UNIQUE(course_id,key)'),
 ('course_cohorts','waitlist_cohort_identity','UNIQUE(id,course_id)'),
 ('course_cohorts','waitlist_cohort_mode','CHECK(mode IS NULL OR mode IN (''waitlist'',''open'',''closed''))'),
 ('course_cohorts','waitlist_cohort_revision','CHECK(revision>=1 AND revision=trunc(revision))'),
 ('course_waitlist_entries','waitlist_entry_cohort_course','FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT'),
 ('course_waitlist_entries','waitlist_entry_contact','CHECK(email_normalized IS NOT NULL OR phone_normalized IS NOT NULL)'),
 ('course_waitlist_entries','waitlist_entry_email','CHECK(email_normalized IS NULL OR (length(email_normalized) BETWEEN 3 AND 254 AND email_normalized=lower(trim(email_normalized)) AND email_normalized LIKE ''%@%''))'),
 ('course_waitlist_entries','waitlist_entry_phone','CHECK(phone_normalized IS NULL OR phone_normalized ~ ''^[+][1-9][0-9]{1,14}$'')'),
 ('course_waitlist_entries','waitlist_entry_name','CHECK(length(trim(full_name)) BETWEEN 1 AND 120 AND full_name=trim(full_name) AND full_name !~ ''[[:cntrl:]]'')'),
 ('course_waitlist_entries','waitlist_entry_status','CHECK(status IN (''waiting'',''notified'',''converted'',''unsubscribed''))'),
 ('course_waitlist_entries','waitlist_entry_revision','CHECK(revision>=1 AND revision=trunc(revision))'),
 ('course_waitlist_entries','waitlist_entry_source','CHECK(first_source IN (''course_page'',''catalog'',''direct'',''admin_import''))'),
 ('course_waitlist_status_events','waitlist_event_status','CHECK(to_status IN (''waiting'',''notified'',''converted'',''unsubscribed'') AND (from_status IS NULL OR from_status IN (''waiting'',''notified'',''converted'',''unsubscribed'')))'),
 ('course_waitlist_status_events','waitlist_event_actor','CHECK((actor_id IS NOT NULL)::int + (service_actor IS NOT NULL)::int = 1)')
 ) AS constraints(table_name,constraint_name,definition) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=item.table_name::regclass AND conname=item.constraint_name) THEN
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',item.table_name,item.constraint_name,item.definition);
 END IF;
 END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_course_email ON course_waitlist_entries(course_id,email_normalized) WHERE email_normalized IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS waitlist_course_phone ON course_waitlist_entries(course_id,phone_normalized) WHERE phone_normalized IS NOT NULL;
CREATE INDEX IF NOT EXISTS waitlist_course_status_created ON course_waitlist_entries(course_id,status,created_at,id);
CREATE INDEX IF NOT EXISTS waitlist_cohort_status_created ON course_waitlist_entries(course_id,cohort_id,status,created_at,id);
-- Native relationships use RESTRICT on every FK, including schema-push defaults.
DO $$ DECLARE t text; c record; BEGIN
 FOREACH t IN ARRAY ARRAY['course_registration_policies','course_waitlist_configurations','course_cohorts','course_waitlist_entries','course_waitlist_status_events'] LOOP
 FOR c IN SELECT conname,pg_get_constraintdef(oid) def FROM pg_constraint WHERE conrelid=t::regclass AND contype='f' AND confdeltype<>'r' LOOP
 EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',t,c.conname);
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',t,c.conname,regexp_replace(c.def,'ON DELETE [A-Z ]+$','ON DELETE RESTRICT'));
 END LOOP;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION waitlist_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Waitlist evidence retained'; END IF;
 IF current_setting('waitlist.command',true) IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Waitlist command required'; END IF;
 IF TG_TABLE_NAME IN ('course_waitlist_status_events','waitlist_command_audit') AND TG_OP='UPDATE' THEN RAISE EXCEPTION 'Immutable waitlist event'; END IF;
 IF TG_TABLE_NAME='course_waitlist_entries' AND TG_OP='UPDATE' THEN
  IF (to_jsonb(NEW)-ARRAY['status','notified_at','converted_at','unsubscribed_at','status_changed_at','revision','updated_at']) IS DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['status','notified_at','converted_at','unsubscribed_at','status_changed_at','revision','updated_at']) THEN RAISE EXCEPTION 'Immutable lead identity'; END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['course_registration_policies','course_waitlist_configurations','course_cohorts','course_waitlist_entries','course_waitlist_status_events','waitlist_command_audit'] LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=t::regclass AND tgname='waitlist_guard') THEN
 EXECUTE format('CREATE TRIGGER waitlist_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION waitlist_guard()',t);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=t::regclass AND tgname='waitlist_no_truncate') THEN
 EXECUTE format('CREATE TRIGGER waitlist_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION waitlist_guard()',t);
 END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION waitlist_course_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM course_registration_policies WHERE course_id=OLD.id) AND
 (NEW.commerce_registration_mode IS DISTINCT FROM OLD.commerce_registration_mode OR NEW.interest_form_open IS DISTINCT FROM OLD.interest_form_open) AND
 current_setting('waitlist.command',true) IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Use registration facade'; END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='courses'::regclass AND tgname='waitlist_course_guard') THEN
 CREATE TRIGGER waitlist_course_guard BEFORE UPDATE ON courses FOR EACH ROW EXECUTE FUNCTION waitlist_course_guard();
 END IF;
END $$;
-- Payload lock relations are metadata only; no lead cascade is permitted.
DO $$ DECLARE t text; BEGIN
 IF to_regclass('payload_locked_documents_rels') IS NOT NULL THEN
 FOREACH t IN ARRAY ARRAY['course_registration_policies','course_waitlist_configurations','course_cohorts','course_waitlist_entries','course_waitlist_status_events'] LOOP
 EXECUTE format('ALTER TABLE payload_locked_documents_rels ADD COLUMN IF NOT EXISTS %I integer REFERENCES %I(id) ON DELETE RESTRICT',t||'_id',t);
 END LOOP;
 END IF;
END $$;

-- Optional display metadata; existing contact evidence is untouched.
ALTER TABLE course_waitlist_configurations ADD COLUMN IF NOT EXISTS price_stages jsonb;
ALTER TABLE course_waitlist_configurations ADD COLUMN IF NOT EXISTS form_hint varchar;
ALTER TABLE course_waitlist_configurations ADD COLUMN IF NOT EXISTS submit_note varchar;
