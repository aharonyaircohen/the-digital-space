-- Additive Grow/Make intent, link binding, decision and approval storage.
-- Historical payments, enrollments, consents and checkout intents are untouched.
ALTER TABLE checkout_intents
 ADD COLUMN IF NOT EXISTS provider text,
 ADD COLUMN IF NOT EXISTS environment text,
 ADD COLUMN IF NOT EXISTS grow_make_reference text,
 ADD COLUMN IF NOT EXISTS notify_secret_hash text,
 ADD COLUMN IF NOT EXISTS grow_make_idempotency_key text;

ALTER TABLE payments
 ADD COLUMN IF NOT EXISTS environment text,
 ADD COLUMN IF NOT EXISTS grow_make_reference text,
 ADD COLUMN IF NOT EXISTS decision_digest text,
 ADD COLUMN IF NOT EXISTS grow_make_review_reason text,
 ADD COLUMN IF NOT EXISTS approval_outcome text,
 ADD COLUMN IF NOT EXISTS approval_eligible boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS approval_attempts integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS grow_make_link_bindings (
 intent_id uuid PRIMARY KEY REFERENCES checkout_intents(id) ON DELETE RESTRICT,
 reference text NOT NULL UNIQUE CHECK(reference ~ '^[a-f0-9]{32}$'),
 environment text NOT NULL CHECK(environment IN ('sandbox','production')),
 payment_url text NOT NULL,
 process_id text NOT NULL,
 process_token_hash text NOT NULL CHECK(process_token_hash ~ '^[a-f0-9]{64}$'),
 payment_link_process_id text NOT NULL,
 payment_link_process_token_hash text NOT NULL CHECK(payment_link_process_token_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS checkout_intents_notify_secret_idx ON checkout_intents(notify_secret_hash);
CREATE INDEX IF NOT EXISTS checkout_intents_grow_make_idempotency_idx ON checkout_intents(grow_make_idempotency_key);
CREATE INDEX IF NOT EXISTS payments_grow_make_intent_idx ON payments(checkout_intent_id) WHERE provider='grow_make';

DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('checkout_intents','checkout_intents_provider_check','CHECK(provider IS NULL OR provider=''grow_make'')'),
 ('checkout_intents','checkout_intents_environment_check','CHECK(environment IS NULL OR environment IN (''sandbox'',''production''))'),
 ('checkout_intents','checkout_intents_grow_make_reference_check','CHECK(grow_make_reference IS NULL OR grow_make_reference ~ ''^[a-f0-9]{32}$'')'),
 ('checkout_intents','checkout_intents_notify_secret_hash_check','CHECK(notify_secret_hash IS NULL OR notify_secret_hash ~ ''^[a-f0-9]{64}$'')'),
 ('checkout_intents','checkout_intents_grow_make_idempotency_key_check','CHECK(grow_make_idempotency_key IS NULL OR grow_make_idempotency_key ~ ''^[a-f0-9]{64}$'')'),
 ('checkout_intents','checkout_intents_grow_make_reference_key','UNIQUE(grow_make_reference)'),
 ('checkout_intents','checkout_intents_notify_secret_hash_key','UNIQUE(notify_secret_hash)'),
 ('checkout_intents','checkout_intents_grow_make_idempotency_key_key','UNIQUE(grow_make_idempotency_key)'),
 ('payments','payments_environment_check','CHECK(environment IS NULL OR environment IN (''sandbox'',''production''))'),
 ('payments','payments_grow_make_reference_check','CHECK(grow_make_reference IS NULL OR grow_make_reference ~ ''^[a-f0-9]{32}$'')'),
 ('payments','payments_decision_digest_check','CHECK(decision_digest IS NULL OR decision_digest ~ ''^[a-f0-9]{64}$'')'),
 ('payments','payments_approval_outcome_check','CHECK(approval_outcome IS NULL OR approval_outcome IN (''pending'',''approved'',''failed''))'),
 ('payments','payments_grow_make_env_transaction_key','UNIQUE(provider,environment,transaction_id)')
 ) AS constraints(table_name,constraint_name,definition) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=item.table_name::regclass AND conname=item.constraint_name) THEN
 EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',item.table_name,item.constraint_name,item.definition);
 END IF;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION grow_make_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Grow/Make evidence is retained and immutable' USING ERRCODE='23514'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['grow_make_link_bindings'] LOOP
 EXECUTE format('DROP TRIGGER IF EXISTS grow_make_immutable ON %I',t);
 EXECUTE format('CREATE TRIGGER grow_make_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION grow_make_evidence_immutable()',t);
 EXECUTE format('DROP TRIGGER IF EXISTS grow_make_no_truncate ON %I',t);
 EXECUTE format('CREATE TRIGGER grow_make_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION grow_make_evidence_immutable()',t);
 END LOOP;
END $$;

-- Personal-link intents bind to the later B response, never a fictional fixed page.
ALTER TABLE checkout_intents ALTER COLUMN expected_page_id DROP NOT NULL;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='checkout_intents'::regclass AND conname='checkout_intents_page_binding_v1') THEN
 ALTER TABLE checkout_intents ADD CONSTRAINT checkout_intents_page_binding_v1 CHECK
 ((provider IS NOT NULL AND provider='grow_make' AND expected_page_id IS NULL) OR (provider IS NULL AND expected_page_id IS NOT NULL));
 END IF;
END $$;
ALTER TABLE checkout_intents ADD COLUMN IF NOT EXISTS learner_id integer REFERENCES users(id) ON DELETE RESTRICT;
-- Keep legacy uniqueness while allowing the same provider transaction ID in distinct environments.
DROP INDEX IF EXISTS "provider_transactionId_idx";
CREATE UNIQUE INDEX IF NOT EXISTS payments_legacy_transaction_key ON payments(provider,transaction_id) WHERE provider <> 'grow_make';

-- Mirror only existing explicit runtime SELECT/INSERT grants; bindings are immutable.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT r.rolname,a.privilege_type FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
 WHERE c.oid='checkout_intents'::regclass AND a.grantee<>c.relowner AND a.privilege_type IN ('SELECT','INSERT') LOOP
 EXECUTE format('GRANT %s ON grow_make_link_bindings TO %I',item.privilege_type,item.rolname);
 END LOOP;
END $$;

DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='checkout_intents'::regclass AND conname='checkout_intents_make_identity_binding') THEN
 ALTER TABLE checkout_intents ADD CONSTRAINT checkout_intents_make_identity_binding CHECK
 (provider IS DISTINCT FROM 'grow_make' OR (environment IS NOT NULL AND grow_make_reference IS NOT NULL AND notify_secret_hash IS NOT NULL AND grow_make_idempotency_key IS NOT NULL AND learner_id IS NOT NULL));
 END IF;
END $$;
