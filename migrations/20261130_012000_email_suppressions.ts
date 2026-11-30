import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  -- Must stay identical to normalizeEmailAddress in emails/normalize-address.ts:
  -- lowercase, and strip leading/trailing space, tab, LF, CR, FF, VT, and NBSP (U+00A0).
  CREATE OR REPLACE FUNCTION normalize_email_address(value text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  STRICT
  AS $normalize_email_address$
    SELECT lower(regexp_replace(value,
      '^[ ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || chr(160) || ']+|[ ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || chr(160) || ']+$',
      '', 'g'))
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
  DROP TABLE IF EXISTS "email_suppressions" CASCADE;
  DROP TYPE IF EXISTS "enum_email_suppressions_reason";
  DROP FUNCTION IF EXISTS normalize_email_address(text);
  `)
}
