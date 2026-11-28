import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_users_source" AS ENUM('manual', 'csv_import', 'smoove_import', 'payment_webhook', 'other');
  ALTER TABLE "users" ADD COLUMN "phone" varchar;
  ALTER TABLE "users" ADD COLUMN "marketing_consent" boolean DEFAULT false;
  ALTER TABLE "users" ADD COLUMN "marketing_consent_at" timestamp(3) with time zone;
  ALTER TABLE "users" ADD COLUMN "source" "enum_users_source" DEFAULT 'manual';
  ALTER TABLE "users" ADD COLUMN "external_ids_smoove_id" varchar;
  ALTER TABLE "users" ADD COLUMN "external_ids_brevo_id" varchar;
  ALTER TABLE "users" ADD COLUMN "external_ids_payment_customer_id" varchar;
  ALTER TABLE "users" ADD COLUMN "notes" varchar;
  ALTER TABLE "courses" ADD COLUMN "slug" varchar;
  CREATE INDEX "users_external_ids_external_ids_smoove_id_idx" ON "users" USING btree ("external_ids_smoove_id");
  CREATE INDEX "users_external_ids_external_ids_brevo_id_idx" ON "users" USING btree ("external_ids_brevo_id");
  CREATE INDEX "users_external_ids_external_ids_payment_customer_id_idx" ON "users" USING btree ("external_ids_payment_customer_id");
  CREATE UNIQUE INDEX "courses_slug_idx" ON "courses" USING btree ("slug");
  UPDATE "users" SET "name"=left(btrim("email"),120)
    WHERE role='learner' AND nullif(btrim(name),'') IS NULL;
  ALTER TABLE "users" ADD CONSTRAINT "learner_name_required" CHECK (role <> 'learner' OR nullif(btrim(name),'') IS NOT NULL);
  CREATE UNIQUE INDEX "users_normalized_email_unique" ON "users" (lower(btrim(email)));
  CREATE FUNCTION revoke_disabled_learner_google_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    DELETE FROM google_learner_sessions WHERE user_id=NEW.id;
    RETURN NEW;
  END $$;
  CREATE TRIGGER revoke_disabled_learner_google_sessions AFTER UPDATE OF disabled ON users
    FOR EACH ROW WHEN (NEW.disabled AND NOT OLD.disabled AND NEW.role='learner')
    EXECUTE FUNCTION revoke_disabled_learner_google_sessions();`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TRIGGER revoke_disabled_learner_google_sessions ON users;
  DROP FUNCTION revoke_disabled_learner_google_sessions();
  DROP INDEX "users_normalized_email_unique";
  ALTER TABLE "users" DROP CONSTRAINT "learner_name_required";
  DROP INDEX "users_external_ids_external_ids_smoove_id_idx";
  DROP INDEX "users_external_ids_external_ids_brevo_id_idx";
  DROP INDEX "users_external_ids_external_ids_payment_customer_id_idx";
  DROP INDEX "courses_slug_idx";
  ALTER TABLE "users" DROP COLUMN "phone";
  ALTER TABLE "users" DROP COLUMN "marketing_consent";
  ALTER TABLE "users" DROP COLUMN "marketing_consent_at";
  ALTER TABLE "users" DROP COLUMN "source";
  ALTER TABLE "users" DROP COLUMN "external_ids_smoove_id";
  ALTER TABLE "users" DROP COLUMN "external_ids_brevo_id";
  ALTER TABLE "users" DROP COLUMN "external_ids_payment_customer_id";
  ALTER TABLE "users" DROP COLUMN "notes";
  ALTER TABLE "courses" DROP COLUMN "slug";
  DROP TYPE "public"."enum_users_source";`)
}
