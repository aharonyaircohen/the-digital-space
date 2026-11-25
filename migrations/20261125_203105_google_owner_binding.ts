import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE google_admin_owner_binding (
      slot smallint PRIMARY KEY CHECK (slot=1),
      principal_id integer NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
      source_learner_id integer NOT NULL CHECK (source_learner_id > 0 AND source_learner_id <> principal_id),
      issuer varchar(128) NOT NULL CHECK (issuer='https://accounts.google.com'),
      subject_hash varchar(64) NOT NULL CHECK (subject_hash ~ '^[a-f0-9]{64}$'),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE FUNCTION refuse_google_owner_binding_mutation() RETURNS trigger LANGUAGE plpgsql AS $guard$
    BEGIN
      RAISE EXCEPTION 'Owner binding is immutable';
    END;
    $guard$;
    CREATE TRIGGER protect_google_owner_binding BEFORE UPDATE OR DELETE ON google_admin_owner_binding
      FOR EACH ROW EXECUTE FUNCTION refuse_google_owner_binding_mutation();
  `)
}

export async function down(): Promise<void> {
  throw new Error('No destructive owner binding down migration')
}
