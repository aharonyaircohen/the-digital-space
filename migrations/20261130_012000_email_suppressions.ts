import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  -- Must stay identical to normalizeEmailAddress in emails/normalize-address.ts:
  -- strip only leading/trailing ASCII whitespace (space, tab, LF, CR, FF, VT), then
  -- lowercase only ASCII A-Z. Non-ASCII characters are left untouched.
  CREATE OR REPLACE FUNCTION normalize_email_address(value text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  STRICT
  AS $normalize_email_address$
    SELECT translate(regexp_replace(value,
      '^[ ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || ']+|[ ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || ']+$',
      '', 'g'),
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
  $normalize_email_address$;

  ALTER TYPE "enum_email_sends_status" ADD VALUE IF NOT EXISTS 'skipped';

  CREATE TYPE "enum_email_suppressions_reason" AS ENUM('manual', 'hard_bounce', 'complaint', 'invalid');

  CREATE TABLE "email_suppressions" (
    "id" serial PRIMARY KEY NOT NULL,
    "email" varchar NOT NULL,
    "reason" "enum_email_suppressions_reason" NOT NULL,
    "note" varchar,
    "created_by_id" integer,
    "cleared_at" timestamp(3) with time zone,
    "cleared_by_id" integer,
    "cleared_note" varchar,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "email_suppressions" ADD CONSTRAINT "email_suppressions_created_by_id_users_id_fk"
    FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "email_suppressions" ADD CONSTRAINT "email_suppressions_cleared_by_id_users_id_fk"
    FOREIGN KEY ("cleared_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;

  CREATE UNIQUE INDEX "email_suppressions_email_active_idx" ON "email_suppressions" USING btree ("email") WHERE "cleared_at" IS NULL;
  CREATE INDEX "email_suppressions_email_idx" ON "email_suppressions" USING btree ("email");
  CREATE INDEX "email_suppressions_cleared_at_idx" ON "email_suppressions" USING btree ("cleared_at");
  CREATE INDEX "email_suppressions_created_at_idx" ON "email_suppressions" USING btree ("created_at");
  CREATE INDEX "email_suppressions_updated_at_idx" ON "email_suppressions" USING btree ("updated_at");
  CREATE INDEX "email_suppressions_created_by_idx" ON "email_suppressions" USING btree ("created_by_id");
  CREATE INDEX "email_suppressions_cleared_by_idx" ON "email_suppressions" USING btree ("cleared_by_id");

  -- Every insert/update takes the same per-address advisory lock as addSuppression, so
  -- collection creates and raw SQL cannot race a send or another suppression. The trigger
  -- also stores the canonical address used for lookup, locking, and dispatch.
  CREATE OR REPLACE FUNCTION lock_email_suppression_address()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $lock_email_suppression_address$
  BEGIN
    NEW.email := normalize_email_address(NEW.email);
    PERFORM pg_advisory_xact_lock(2026113012::int, hashtext(NEW.email));
    RETURN NEW;
  END;
  $lock_email_suppression_address$;

  CREATE TRIGGER "email_suppressions_lock_address"
    BEFORE INSERT OR UPDATE ON "email_suppressions"
    FOR EACH ROW EXECUTE FUNCTION lock_email_suppression_address();

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "email_suppressions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_email_suppressions_fk"
    FOREIGN KEY ("email_suppressions_id") REFERENCES "public"."email_suppressions"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_email_suppressions_id_idx" ON "payload_locked_documents_rels" USING btree ("email_suppressions_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_email_suppressions_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_email_suppressions_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "email_suppressions_id";
  DROP TRIGGER IF EXISTS "email_suppressions_lock_address" ON "email_suppressions";
  DROP TABLE IF EXISTS "email_suppressions" CASCADE;
  DROP FUNCTION IF EXISTS lock_email_suppression_address();
  DROP TYPE IF EXISTS "enum_email_suppressions_reason";
  DROP FUNCTION IF EXISTS normalize_email_address(text);
  `)
}
