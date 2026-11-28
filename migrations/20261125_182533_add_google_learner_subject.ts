import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "users" ADD COLUMN "google_subject" varchar;
  CREATE UNIQUE INDEX "users_google_subject_idx" ON "users" USING btree ("google_subject");
  CREATE TABLE "google_learner_attempts" (
    browser_hash varchar(64) PRIMARY KEY, nonce_hash varchar(64) NOT NULL,
    return_path varchar(64) NOT NULL, prior_session_hash varchar(64),
    session_generation varchar(64) NOT NULL, expires_at timestamptz NOT NULL
  );
  CREATE INDEX google_learner_attempts_expiry ON google_learner_attempts(expires_at);
  CREATE TABLE "google_learner_sessions" (
    session_hash varchar(64) PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_generation varchar(64) NOT NULL, idle_until timestamptz NOT NULL, expires_at timestamptz NOT NULL
  );
  CREATE INDEX google_learner_sessions_expiry ON google_learner_sessions(expires_at);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "google_learner_sessions";
   DROP TABLE "google_learner_attempts";
   DROP INDEX "users_google_subject_idx";
  ALTER TABLE "users" DROP COLUMN "google_subject";`)
}
