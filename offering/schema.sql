-- Additive expansion. Existing commercial values and all historical evidence remain.
ALTER TABLE courses
 ADD COLUMN IF NOT EXISTS commerce_price_minor numeric,
 ADD COLUMN IF NOT EXISTS commerce_currency text DEFAULT 'ILS',
 ADD COLUMN IF NOT EXISTS commerce_grow_page_url text,
 ADD COLUMN IF NOT EXISTS commerce_grow_page_id text,
 ADD COLUMN IF NOT EXISTS commerce_revision numeric DEFAULT 0,
 ADD COLUMN IF NOT EXISTS commerce_registration_mode text DEFAULT 'closed',
 ADD COLUMN IF NOT EXISTS commerce_opens_at timestamptz,
 ADD COLUMN IF NOT EXISTS commerce_closes_at timestamptz,
 ADD COLUMN IF NOT EXISTS commerce_verification_policy text,
 ADD COLUMN IF NOT EXISTS commerce_intent_required_at timestamptz,
 ADD COLUMN IF NOT EXISTS commerce_reconciled boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS schedule_payment_requires_dates boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS schedule_dates_announced boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS schedule_starts_at timestamptz,
 ADD COLUMN IF NOT EXISTS schedule_ends_at timestamptz,
 ADD COLUMN IF NOT EXISTS schedule_intro_evening_at timestamptz,
 ADD COLUMN IF NOT EXISTS schedule_intro_evening_cutoff timestamptz,
 ADD COLUMN IF NOT EXISTS schedule_time_zone text DEFAULT 'Asia/Jerusalem',
 ADD COLUMN IF NOT EXISTS landing_enabled boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS landing_published boolean DEFAULT false,
 ADD COLUMN IF NOT EXISTS landing_template text DEFAULT 'generic',
 ADD COLUMN IF NOT EXISTS landing_hero_title text,
 ADD COLUMN IF NOT EXISTS landing_lead text,
 ADD COLUMN IF NOT EXISTS landing_sections jsonb,
 ADD COLUMN IF NOT EXISTS landing_faqs jsonb,
 ADD COLUMN IF NOT EXISTS landing_hero_id integer REFERENCES site_article_media(id) ON DELETE RESTRICT,
 ADD COLUMN IF NOT EXISTS landing_seo_title text,
 ADD COLUMN IF NOT EXISTS landing_seo_description text,
 ADD COLUMN IF NOT EXISTS landing_share_image_id integer REFERENCES site_article_media(id) ON DELETE RESTRICT,
 ADD COLUMN IF NOT EXISTS landing_consent_revision text,
 ADD COLUMN IF NOT EXISTS landing_screening_policy text,
 ADD COLUMN IF NOT EXISTS landing_whats_app_url text;
CREATE TABLE IF NOT EXISTS offering_migration_journal (
 course_id integer PRIMARY KEY REFERENCES courses(id) ON DELETE RESTRICT,
 original_course jsonb NOT NULL, prices jsonb NOT NULL, hashes jsonb NOT NULL,
 original_effective_config jsonb, reconciliation jsonb, recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS offering_policy_history (
 id bigserial PRIMARY KEY, course_id integer NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
 revision bigint NOT NULL, effective_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 policy text NOT NULL CHECK(policy IN ('intentRequired','legacyGrandfathered')),
 expected_price_minor bigint, expected_page_id text, consent_revision text, screening_policy text,
 UNIQUE(course_id,revision)
);
CREATE TABLE IF NOT EXISTS offering_policies (
 id serial PRIMARY KEY, key text NOT NULL UNIQUE, kind text NOT NULL CHECK(kind IN ('consent','screening')),
 snapshot jsonb NOT NULL, approved_by text NOT NULL, approval_reference text NOT NULL,
 published_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE payload_locked_documents_rels ADD COLUMN IF NOT EXISTS offering_policies_id integer REFERENCES offering_policies(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS payload_locked_documents_rels_offering_policies_id_idx ON payload_locked_documents_rels(offering_policies_id);
CREATE TABLE IF NOT EXISTS checkout_intents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), course_id integer NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
 commercial_revision bigint NOT NULL, price_minor bigint NOT NULL CHECK(price_minor BETWEEN 1 AND 9999999999),
 currency text NOT NULL CHECK(currency='ILS'), expected_page_id text NOT NULL,
 consent_id integer NOT NULL REFERENCES course_consents(id) ON DELETE RESTRICT,
 consent_revision text NOT NULL REFERENCES offering_policies(key) ON DELETE RESTRICT,
 consent_snapshot jsonb NOT NULL, screening_id integer REFERENCES course_screenings(id) ON DELETE RESTRICT,
 screening_policy text REFERENCES offering_policies(key) ON DELETE RESTRICT,
 login_email text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'created' CHECK(status IN ('created','paid','expired','review')),
 payment_id integer UNIQUE REFERENCES payments(id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS offering_attempts (
 id bigserial PRIMARY KEY, ip_hash text NOT NULL, email_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS offering_attempts_clock ON offering_attempts(created_at);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS verification_version text,
 ADD COLUMN IF NOT EXISTS evaluated_price_minor bigint,
 ADD COLUMN IF NOT EXISTS policy_history_id bigint REFERENCES offering_policy_history(id) ON DELETE RESTRICT,
 ADD COLUMN IF NOT EXISTS checkout_intent_id uuid REFERENCES checkout_intents(id) ON DELETE RESTRICT;
-- Capture raw authorities before activating any new reader. No presumed env default.
INSERT INTO offering_migration_journal(course_id,original_course,prices,hashes)
 SELECT c.id,to_jsonb(c),p.value,jsonb_build_object(
 'verification',encode(sha256(convert_to((p.value->'verification')::text,'UTF8')),'hex'),
 'landing',encode(sha256(convert_to((p.value->'landing')::text,'UTF8')),'hex'),
 'journey',encode(sha256(convert_to((p.value->'journey')::text,'UTF8')),'hex'))
 FROM courses c CROSS JOIN LATERAL (SELECT jsonb_build_object(
 'verification',c.grow_expected_sum,
 'landing',CASE WHEN c.slug='masa-banishima' THEN to_jsonb('520 ₪'::text) ELSE 'null'::jsonb END,
 'journey',coalesce((SELECT jsonb_agg(jsonb_build_object('id',j.id,'slug',j.slug,'copy',j.copy,'status',j._status)) FROM site_journeys j WHERE j.slug::text=c.slug),'[]'::jsonb)) value) p
 ON CONFLICT DO NOTHING;
-- Schema-push may have created these tables before the additive migration.
-- Install exactly the migration constraints, including on repeated local startup.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('offering_migration_journal','offering_migration_journal_course_id_fkey','FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE RESTRICT'),
 ('offering_policy_history','offering_policy_history_course_id_fkey','FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE RESTRICT'),
 ('offering_policy_history','offering_policy_history_policy_check','CHECK(policy IN (''intentRequired'',''legacyGrandfathered''))'),
 ('offering_policy_history','offering_policy_history_course_id_revision_key','UNIQUE(course_id,revision)'),
 ('checkout_intents','checkout_intents_course_id_fkey','FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE RESTRICT'),
 ('checkout_intents','checkout_intents_price_minor_check','CHECK(price_minor BETWEEN 1 AND 9999999999)'),
 ('checkout_intents','checkout_intents_currency_check','CHECK(currency=''ILS'')'),
 ('checkout_intents','checkout_intents_status_check','CHECK(status IN (''created'',''paid'',''expired'',''review''))'),
 ('checkout_intents','checkout_intents_consent_id_fkey','FOREIGN KEY(consent_id) REFERENCES course_consents(id) ON DELETE RESTRICT'),
 ('checkout_intents','checkout_intents_consent_revision_fkey','FOREIGN KEY(consent_revision) REFERENCES offering_policies(key) ON DELETE RESTRICT'),
 ('checkout_intents','checkout_intents_screening_id_fkey','FOREIGN KEY(screening_id) REFERENCES course_screenings(id) ON DELETE RESTRICT'),
 ('checkout_intents','checkout_intents_screening_policy_fkey','FOREIGN KEY(screening_policy) REFERENCES offering_policies(key) ON DELETE RESTRICT'),
 ('checkout_intents','checkout_intents_payment_id_fkey','FOREIGN KEY(payment_id) REFERENCES payments(id) ON DELETE RESTRICT')
 ) AS constraints(table_name,constraint_name,definition) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=item.table_name::regclass AND conname=item.constraint_name) THEN
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',item.table_name,item.constraint_name,item.definition);
 END IF;
 END LOOP;
END $$;
-- Only expansion snapshots with no policy qualify. New courses are intentRequired
-- from insertion and can never acquire this compatibility interval. Negative
-- infinity covers authenticated inbox rows retained before expansion as well.
INSERT INTO offering_policy_history(course_id,revision,effective_at,policy,expected_price_minor,expected_page_id)
 SELECT c.id,0,'-infinity','legacyGrandfathered',
 CASE WHEN (j.prices->>'verification') ~ '^\d{1,8}(\.\d{1,2})?$' THEN ((j.prices->>'verification')::numeric*100)::bigint END,
 j.original_course->>'grow_page_id'
 FROM courses c JOIN offering_migration_journal j ON j.course_id=c.id
 WHERE c.commerce_verification_policy IS NULL
 ON CONFLICT(course_id,revision) DO NOTHING;
CREATE OR REPLACE FUNCTION offering_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Offering evidence is retained and immutable' USING ERRCODE='23514'; END $$;
CREATE OR REPLACE FUNCTION offering_guard_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'UPDATE' OR OLD.reconciliation IS NOT NULL OR
 NEW.original_course IS DISTINCT FROM OLD.original_course OR NEW.prices IS DISTINCT FROM OLD.prices OR
 NEW.hashes IS DISTINCT FROM OLD.hashes OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at OR
 NEW.course_id IS DISTINCT FROM OLD.course_id OR current_setting('offering.reconcile',true) IS DISTINCT FROM 'reviewed' THEN
 RAISE EXCEPTION 'Immutable migration snapshot'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS offering_journal_guard ON offering_migration_journal;
CREATE TRIGGER offering_journal_guard BEFORE UPDATE OR DELETE ON offering_migration_journal FOR EACH ROW EXECUTE FUNCTION offering_guard_journal();
CREATE OR REPLACE FUNCTION offering_guard_course() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE before_doc jsonb := CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
 after_doc jsonb := to_jsonb(NEW); changed boolean;
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.commerce_verification_policy IS NOT NULL AND NEW.commerce_verification_policy <> 'intentRequired' THEN RAISE EXCEPTION 'New courses require intents'; END IF;
   NEW.commerce_verification_policy := 'intentRequired'; NEW.commerce_intent_required_at := clock_timestamp();
   NEW.commerce_reconciled := true; NEW.commerce_revision := 1;
 ELSE
   IF OLD.commerce_verification_policy='intentRequired' AND NEW.commerce_verification_policy IS DISTINCT FROM 'intentRequired' THEN RAISE EXCEPTION 'Intent policy is irreversible'; END IF;
   IF NEW.commerce_verification_policy='legacyGrandfathered' AND OLD.commerce_verification_policy IS DISTINCT FROM 'legacyGrandfathered'
      AND current_setting('offering.reconcile',true) IS DISTINCT FROM 'reviewed' THEN RAISE EXCEPTION 'Reviewed migration required'; END IF;
   IF current_setting('offering.reconcile',true) IS DISTINCT FROM 'reviewed' THEN NEW.commerce_reconciled := OLD.commerce_reconciled; END IF;
   NEW.commerce_intent_required_at := CASE WHEN OLD.commerce_verification_policy IS DISTINCT FROM 'intentRequired' AND NEW.commerce_verification_policy='intentRequired' THEN clock_timestamp() ELSE OLD.commerce_intent_required_at END;
   SELECT EXISTS(SELECT 1 FROM jsonb_object_keys(after_doc) k WHERE
    (k LIKE 'commerce_%' AND k NOT IN ('commerce_revision','commerce_intent_required_at') OR k LIKE 'schedule_%' OR k LIKE 'landing_%')
    AND after_doc->k IS DISTINCT FROM before_doc->k) INTO changed;
   NEW.commerce_revision := coalesce(OLD.commerce_revision,0) + CASE WHEN changed THEN 1 ELSE 0 END;
 END IF;
 IF NEW.commerce_price_minor IS NOT NULL AND (NEW.commerce_price_minor<>trunc(NEW.commerce_price_minor) OR NEW.commerce_price_minor NOT BETWEEN 1 AND 9999999999) THEN RAISE EXCEPTION 'Invalid minor price'; END IF;
 IF NEW.commerce_registration_mode='scheduled' AND (NEW.commerce_opens_at IS NULL OR NEW.commerce_closes_at IS NULL OR NEW.commerce_opens_at>=NEW.commerce_closes_at) THEN RAISE EXCEPTION 'Invalid registration interval'; END IF;
 IF NEW.schedule_starts_at IS NOT NULL AND NEW.schedule_ends_at IS NOT NULL AND NEW.schedule_starts_at>=NEW.schedule_ends_at THEN RAISE EXCEPTION 'Invalid schedule'; END IF;
 IF NEW.schedule_intro_evening_cutoff>NEW.schedule_intro_evening_at THEN RAISE EXCEPTION 'Invalid intro cutoff'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=coalesce(NEW.schedule_time_zone,'Asia/Jerusalem')) THEN RAISE EXCEPTION 'Invalid time zone'; END IF;
 IF NEW.commerce_reconciled THEN
  NEW.grow_expected_sum := (NEW.commerce_price_minor/100)::numeric(12,2); NEW.grow_page_id := NEW.commerce_grow_page_id; NEW.grow_page_url := NEW.commerce_grow_page_url;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS offering_course_guard ON courses;
CREATE TRIGGER offering_course_guard BEFORE INSERT OR UPDATE ON courses FOR EACH ROW EXECUTE FUNCTION offering_guard_course();
CREATE OR REPLACE FUNCTION offering_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.commerce_verification_policy IS NOT NULL AND (TG_OP='INSERT' OR NEW.commerce_revision IS DISTINCT FROM OLD.commerce_revision) THEN
 INSERT INTO offering_policy_history(course_id,revision,policy,expected_price_minor,expected_page_id,consent_revision,screening_policy)
 VALUES(NEW.id,NEW.commerce_revision,NEW.commerce_verification_policy,NEW.commerce_price_minor,NEW.commerce_grow_page_id,NEW.landing_consent_revision,NEW.landing_screening_policy);
 END IF; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS offering_course_history ON courses;
CREATE TRIGGER offering_course_history AFTER INSERT OR UPDATE ON courses FOR EACH ROW EXECUTE FUNCTION offering_history();
CREATE OR REPLACE FUNCTION offering_guard_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' OR (to_jsonb(NEW)-'status'-'payment_id') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'payment_id')
 OR OLD.status='paid' AND NEW IS DISTINCT FROM OLD OR OLD.payment_id IS NOT NULL AND NEW.payment_id IS DISTINCT FROM OLD.payment_id THEN
 RAISE EXCEPTION 'Immutable checkout evidence'; END IF; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS offering_intent_guard ON checkout_intents;
CREATE TRIGGER offering_intent_guard BEFORE UPDATE OR DELETE ON checkout_intents FOR EACH ROW EXECUTE FUNCTION offering_guard_intent();
-- Root consent evidence also remains exact; no backfilling unknown approval.
DROP TRIGGER IF EXISTS offering_consent_guard ON course_consents;
CREATE TRIGGER offering_consent_guard BEFORE UPDATE OR DELETE ON course_consents FOR EACH ROW EXECUTE FUNCTION offering_evidence_immutable();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['offering_policy_history','offering_policies'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS offering_immutable ON %I',t);
 EXECUTE format('CREATE TRIGGER offering_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION offering_evidence_immutable()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['offering_policy_history','offering_policies','offering_migration_journal','checkout_intents','course_consents','offering_attempts'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS offering_no_truncate ON %I',t);
 EXECUTE format('CREATE TRIGGER offering_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION offering_evidence_immutable()',t);
 END LOOP;
END $$;

ALTER TYPE enum_payments_review_reason ADD VALUE IF NOT EXISTS 'missing_reference';
ALTER TYPE enum_payments_review_reason ADD VALUE IF NOT EXISTS 'course_mismatch';
ALTER TYPE enum_payments_review_reason ADD VALUE IF NOT EXISTS 'intent_expired';
ALTER TYPE enum_payments_review_reason ADD VALUE IF NOT EXISTS 'evidence_missing';

ALTER TYPE enum_payments_review_reason ADD VALUE IF NOT EXISTS 'intent_already_used';
