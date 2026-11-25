import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "users" ADD COLUMN "google_owner_principal" boolean DEFAULT false;
  CREATE TABLE google_admin_attempts (
    browser_hash varchar(64) PRIMARY KEY,
    nonce_hash varchar(64) NOT NULL, prior_hash varchar(64), generation varchar(64) NOT NULL, expires_at timestamptz NOT NULL
  );
  CREATE INDEX google_admin_attempts_expiry ON google_admin_attempts(expires_at);
  CREATE TABLE google_admin_sessions (
    session_hash varchar(64) PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_hash varchar(64) NOT NULL, generation varchar(64) NOT NULL,
    idle_until timestamptz NOT NULL, expires_at timestamptz NOT NULL
  );
  CREATE INDEX google_admin_sessions_expiry ON google_admin_sessions(expires_at);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE google_admin_sessions;
  DROP TABLE google_admin_attempts;
  ALTER TABLE "users" DROP COLUMN "google_owner_principal";`)
}
