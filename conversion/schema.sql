-- Additive, opted-in registration authority. No Course conversion columns.
ALTER TABLE course_cohorts ADD COLUMN IF NOT EXISTS delivery_type varchar NOT NULL DEFAULT 'recorded';
CREATE TABLE IF NOT EXISTS registration_offerings (
 id serial PRIMARY KEY, course_id integer NOT NULL UNIQUE REFERENCES courses(id) ON DELETE RESTRICT,
 cohort_id integer REFERENCES course_cohorts(id) ON DELETE RESTRICT, delivery_type varchar NOT NULL DEFAULT 'recorded',
 state varchar NOT NULL DEFAULT 'draft', priority boolean NOT NULL DEFAULT true,
 capacity integer, recommended_minimum integer, revision integer NOT NULL DEFAULT 1, opening_revision integer NOT NULL DEFAULT 1,
 starts_at timestamptz, expires_at timestamptz, public_opened_at timestamptz,
 draft jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(state IN ('draft','ready','priority_open','public_open','closed','archived')),
 CHECK(delivery_type IN ('recorded','live')),CHECK(capacity IS NULL OR (delivery_type='live' AND capacity>0)),
 CHECK(recommended_minimum IS NULL OR recommended_minimum>0),CHECK(revision>0 AND opening_revision>0),
 CHECK((starts_at IS NULL AND expires_at IS NULL) OR expires_at=starts_at+interval '48 hours')
);
CREATE TABLE IF NOT EXISTS waitlist_invitations (
 id serial PRIMARY KEY, entry_id integer NOT NULL REFERENCES course_waitlist_entries(id) ON DELETE RESTRICT,
 offering_id integer NOT NULL REFERENCES registration_offerings(id) ON DELETE RESTRICT,opening_revision integer NOT NULL,
 expires_at timestamptz,status varchar NOT NULL DEFAULT 'prepared',learner_id integer REFERENCES users(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(entry_id,offering_id,opening_revision),CHECK(status IN ('prepared','active','redeeming','redeemed','expired','cancelled'))
);
CREATE TABLE IF NOT EXISTS conversion_dispatches (
 id serial PRIMARY KEY,offering_id integer NOT NULL REFERENCES registration_offerings(id) ON DELETE RESTRICT,
 opening_revision integer NOT NULL,kind varchar NOT NULL,status varchar NOT NULL DEFAULT 'prepared',
 snapshot jsonb NOT NULL,digest varchar NOT NULL,approved_by integer REFERENCES users(id) ON DELETE RESTRICT,
 approved_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(kind IN ('opening','reminder')),CHECK(status IN ('prepared','approved','cancelled'))
);
CREATE TABLE IF NOT EXISTS conversion_recipients (
 id serial PRIMARY KEY,batch_id integer NOT NULL REFERENCES conversion_dispatches(id) ON DELETE RESTRICT,
 invitation_id integer NOT NULL REFERENCES waitlist_invitations(id) ON DELETE RESTRICT,kind varchar NOT NULL,email varchar NOT NULL,
 status varchar NOT NULL DEFAULT 'pending',attempts integer NOT NULL DEFAULT 0,idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
 provider_id varchar,reason varchar,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(batch_id,email),UNIQUE(invitation_id,kind),CHECK(status IN ('pending','sending','sent','failed','unknown','expired','skipped'))
);
CREATE TABLE IF NOT EXISTS conversion_checkouts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),invitation_id integer REFERENCES waitlist_invitations(id) ON DELETE RESTRICT,
 offering_id integer NOT NULL REFERENCES registration_offerings(id) ON DELETE RESTRICT,opening_revision integer NOT NULL,
 learner_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,request_id uuid NOT NULL UNIQUE,payload_digest varchar NOT NULL,
 status varchar NOT NULL DEFAULT 'pending',provider_reference varchar UNIQUE,payment_id integer UNIQUE REFERENCES payments(id) ON DELETE RESTRICT,
 enrollment_id integer UNIQUE REFERENCES enrollments(id) ON DELETE RESTRICT,recovery_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(status IN ('pending','settled','failed','exception'))
);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_one_live_checkout ON conversion_checkouts(invitation_id) WHERE status IN ('pending','settled','exception');
CREATE TABLE IF NOT EXISTS conversion_journal (
 id serial PRIMARY KEY,offering_id integer REFERENCES registration_offerings(id) ON DELETE RESTRICT,
 kind varchar NOT NULL,actor varchar NOT NULL,command_id uuid UNIQUE,details jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conversion_entry_keyset ON course_waitlist_entries(course_id,status,id);
CREATE INDEX IF NOT EXISTS conversion_invitation_keyset ON waitlist_invitations(offering_id,status,id);
CREATE INDEX IF NOT EXISTS conversion_recipient_keyset ON conversion_recipients(batch_id,status,id);
CREATE OR REPLACE FUNCTION conversion_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') OR (TG_TABLE_NAME='conversion_journal' AND TG_OP='UPDATE') THEN RAISE EXCEPTION 'Conversion evidence is append-only'; END IF;
 IF TG_OP='UPDATE' AND TG_TABLE_NAME='conversion_dispatches' THEN
  IF NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.digest IS DISTINCT FROM OLD.digest OR NEW.offering_id IS DISTINCT FROM OLD.offering_id OR NEW.opening_revision IS DISTINCT FROM OLD.opening_revision OR NEW.kind IS DISTINCT FROM OLD.kind THEN RAISE EXCEPTION 'Immutable conversion snapshot'; END IF;
 END IF;
 IF current_setting('conversion.command',true) IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Conversion command required'; END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['registration_offerings','waitlist_invitations','conversion_dispatches','conversion_recipients','conversion_checkouts','conversion_journal'] LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=t::regclass AND tgname='conversion_guard') THEN
 EXECUTE format('CREATE TRIGGER conversion_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION conversion_guard()',t);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=t::regclass AND tgname='conversion_no_truncate') THEN
 EXECUTE format('CREATE TRIGGER conversion_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION conversion_guard()',t);
 END IF;
 END LOOP;
END $$;
-- A policy command, scheduled legacy opening or direct field edit cannot become
-- another writer for an opted-in conversion. Compatibility projection stays closed.
CREATE OR REPLACE FUNCTION conversion_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM registration_offerings WHERE course_id=NEW.course_id AND state<>'archived') AND NEW.mode<>'closed' THEN RAISE EXCEPTION 'Use conversion registration authority'; END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='course_registration_policies'::regclass AND tgname='conversion_policy_guard') THEN
 CREATE TRIGGER conversion_policy_guard BEFORE INSERT OR UPDATE ON course_registration_policies FOR EACH ROW EXECUTE FUNCTION conversion_policy_guard();
 END IF;
END $$;
-- Existing databases receive the same uniqueness even when Payload created tables.
CREATE UNIQUE INDEX IF NOT EXISTS conversion_offering_course ON registration_offerings(course_id);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_invitation_scope ON waitlist_invitations(entry_id,offering_id,opening_revision);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_recipient_address ON conversion_recipients(batch_id,email);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_logical_message ON conversion_recipients(invitation_id,kind);
CREATE UNIQUE INDEX IF NOT EXISTS conversion_command_identity ON conversion_journal(command_id) WHERE command_id IS NOT NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS conversion_checkout_id uuid REFERENCES conversion_checkouts(id) ON DELETE RESTRICT;
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS conversion_offering_id integer REFERENCES registration_offerings(id) ON DELETE RESTRICT;
ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS conversion_checkout_id uuid REFERENCES conversion_checkouts(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS conversion_enrollment_checkout ON enrollments(conversion_checkout_id) WHERE conversion_checkout_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS conversion_payment_checkout ON payments(conversion_checkout_id) WHERE conversion_checkout_id IS NOT NULL;
-- Payload schema-push does not install SQL defaults for function-valued defaults.
ALTER TABLE conversion_journal ALTER COLUMN occurred_at SET DEFAULT clock_timestamp();
ALTER TABLE registration_offerings ALTER COLUMN state SET DEFAULT 'draft';
ALTER TABLE registration_offerings ALTER COLUMN delivery_type SET DEFAULT 'recorded';
ALTER TABLE registration_offerings ALTER COLUMN revision SET DEFAULT 1;
ALTER TABLE registration_offerings ALTER COLUMN opening_revision SET DEFAULT 1;
ALTER TABLE registration_offerings ALTER COLUMN draft SET DEFAULT '{}';
ALTER TABLE waitlist_invitations ALTER COLUMN status SET DEFAULT 'prepared';
ALTER TABLE conversion_dispatches ALTER COLUMN status SET DEFAULT 'prepared';
REVOKE UPDATE,DELETE,TRUNCATE ON conversion_journal FROM PUBLIC;
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('registration_offerings','conversion_state','CHECK(state IN (''draft'',''ready'',''priority_open'',''public_open'',''closed'',''archived''))'),
 ('registration_offerings','conversion_delivery','CHECK(delivery_type IN (''recorded'',''live''))'),
 ('registration_offerings','conversion_capacity','CHECK(capacity IS NULL OR (delivery_type=''live'' AND capacity>0))'),
 ('registration_offerings','conversion_minimum','CHECK(recommended_minimum IS NULL OR recommended_minimum>0)'),
 ('registration_offerings','conversion_duration','CHECK((starts_at IS NULL AND expires_at IS NULL) OR (starts_at IS NOT NULL AND expires_at=starts_at+interval ''48 hours''))'),
 ('registration_offerings','conversion_cohort_course','FOREIGN KEY(cohort_id,course_id) REFERENCES course_cohorts(id,course_id) ON DELETE RESTRICT'),
 ('conversion_recipients','conversion_recipient_batch','FOREIGN KEY(batch_id) REFERENCES conversion_dispatches(id) ON DELETE RESTRICT'),
 ('conversion_recipients','conversion_recipient_invitation','FOREIGN KEY(invitation_id) REFERENCES waitlist_invitations(id) ON DELETE RESTRICT'),
 ('conversion_checkouts','conversion_checkout_offering','FOREIGN KEY(offering_id) REFERENCES registration_offerings(id) ON DELETE RESTRICT'),
 ('conversion_checkouts','conversion_checkout_invitation','FOREIGN KEY(invitation_id) REFERENCES waitlist_invitations(id) ON DELETE RESTRICT'),
 ('conversion_checkouts','conversion_checkout_learner','FOREIGN KEY(learner_id) REFERENCES users(id) ON DELETE RESTRICT'),
 ('conversion_checkouts','conversion_checkout_payment','FOREIGN KEY(payment_id) REFERENCES payments(id) ON DELETE RESTRICT'),
 ('conversion_checkouts','conversion_checkout_enrollment','FOREIGN KEY(enrollment_id) REFERENCES enrollments(id) ON DELETE RESTRICT')
 ) AS constraints(table_name,constraint_name,definition) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=item.table_name::regclass AND conname=item.constraint_name) THEN
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',item.table_name,item.constraint_name,item.definition);
 END IF;
 END LOOP;
END $$;

-- Payload document locks reference every registered collection. These cascading
-- FKs remove lock metadata only; conversion evidence remains protected above.
DO $$ DECLARE t text; constraint_name text; BEGIN
 IF to_regclass('payload_locked_documents_rels') IS NOT NULL THEN
 FOREACH t IN ARRAY ARRAY['registration_offerings','waitlist_invitations','conversion_dispatches','conversion_journal'] LOOP
 EXECUTE format('ALTER TABLE payload_locked_documents_rels ADD COLUMN IF NOT EXISTS %I integer',t||'_id');
 constraint_name := 'payload_locked_documents_rels_'||t||'_fk';
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='payload_locked_documents_rels'::regclass AND conname=constraint_name) THEN
 EXECUTE format('ALTER TABLE payload_locked_documents_rels ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I(id) ON DELETE CASCADE ON UPDATE NO ACTION',constraint_name,t||'_id',t);
 END IF;
 EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON payload_locked_documents_rels USING btree (%I)','payload_locked_documents_rels_'||t||'_id_idx',t||'_id');
 END LOOP;
 END IF;
END $$;
