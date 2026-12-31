import {pgTable,uuid,integer,text,timestamp} from 'drizzle-orm/pg-core'
import type {Pool} from '../database/transaction.ts'
/** Separate authority: never insert a public registration offering or invitation. */
export const simulationTables={payment_simulation_checkouts:pgTable('payment_simulation_checkouts',{
 id:uuid().primaryKey(),learnerId:integer('learner_id').notNull(),journey:text().notNull(),entryId:integer('entry_id'),
 invitationStatus:text('invitation_status').notNull(),status:text().notNull().default('pending'),
 expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
})}
export const simulationSchemaSQL=`
CREATE TABLE IF NOT EXISTS payment_simulation_checkouts (
 id uuid PRIMARY KEY REFERENCES checkout_intents(id) ON DELETE RESTRICT,
 learner_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 journey text NOT NULL CHECK(journey IN ('normal','conversion')),
 entry_id integer REFERENCES course_waitlist_entries(id) ON DELETE RESTRICT,
 invitation_status text NOT NULL CHECK(invitation_status IN ('none','redeeming','active','redeemed')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','settled','failed')),
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((journey='normal' AND entry_id IS NULL AND invitation_status='none') OR
       (journey='conversion' AND entry_id IS NOT NULL AND invitation_status<>'none'))
);
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('simulation_intent_fk','FOREIGN KEY(id) REFERENCES checkout_intents(id) ON DELETE RESTRICT'),
 ('simulation_learner_fk','FOREIGN KEY(learner_id) REFERENCES users(id) ON DELETE RESTRICT'),
 ('simulation_entry_fk','FOREIGN KEY(entry_id) REFERENCES course_waitlist_entries(id) ON DELETE RESTRICT'),
 ('simulation_journey','CHECK(journey IN (''normal'',''conversion''))'),
 ('simulation_invitation','CHECK(invitation_status IN (''none'',''redeeming'',''active'',''redeemed''))'),
 ('simulation_status','CHECK(status IN (''pending'',''settled'',''failed''))'),
 ('simulation_scope','CHECK((journey=''normal'' AND entry_id IS NULL AND invitation_status=''none'') OR (journey=''conversion'' AND entry_id IS NOT NULL AND invitation_status<>''none''))')
 ) AS checks(name,definition) LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='payment_simulation_checkouts'::regclass AND conname=item.name) THEN
 EXECUTE format('ALTER TABLE payment_simulation_checkouts ADD CONSTRAINT %I %s',item.name,item.definition);
 END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION payment_simulation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Simulation evidence retained'; END IF;
 IF current_setting('simulation.command',true) IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'Simulation command required'; END IF;
 IF TG_OP='UPDATE' AND ((to_jsonb(NEW)-'status'-'invitation_status') IS DISTINCT FROM (to_jsonb(OLD)-'status'-'invitation_status') OR OLD.status<>'pending') THEN RAISE EXCEPTION 'Immutable simulation evidence'; END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='payment_simulation_checkouts'::regclass AND tgname='simulation_guard') THEN
 CREATE TRIGGER simulation_guard BEFORE INSERT OR UPDATE OR DELETE ON payment_simulation_checkouts FOR EACH ROW EXECUTE FUNCTION payment_simulation_guard();
 CREATE TRIGGER simulation_no_truncate BEFORE TRUNCATE ON payment_simulation_checkouts FOR EACH STATEMENT EXECUTE FUNCTION payment_simulation_guard();
 END IF;
END $$;
-- Inherit only explicit runtime DML grants from the intent table. No public,
-- ownership, DDL, DELETE or TRUNCATE capability is introduced.
DO $$ DECLARE item record; BEGIN
 FOR item IN SELECT r.rolname,a.privilege_type FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
 WHERE c.oid='checkout_intents'::regclass AND a.grantee<>c.relowner AND a.privilege_type IN ('SELECT','INSERT','UPDATE') LOOP
 EXECUTE format('GRANT %s ON payment_simulation_checkouts TO %I',item.privilege_type,item.rolname);
 END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS payment_simulation_learner ON payment_simulation_checkouts(learner_id);
`
export async function ensureLocalSimulationSchema(pool:Pool){await pool.query(simulationSchemaSQL)}
