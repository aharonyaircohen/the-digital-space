import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_domain_events_status" AS ENUM('pending', 'failed', 'delivered', 'dead', 'skipped_not_configured', 'skipped_ineligible');
  CREATE TYPE "public"."enum_webhook_inbox_status" AS ENUM('pending', 'failed', 'processed');
  CREATE TABLE "webhook_inbox" (
   "id" serial PRIMARY KEY NOT NULL,
   "provider" varchar NOT NULL,
   "external_event_id" varchar NOT NULL,
   "payload" jsonb NOT NULL,
   "status" "enum_webhook_inbox_status" DEFAULT 'pending' NOT NULL,
   "error" text,
   "received_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
   "processed_at" timestamp(3) with time zone,
   "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
   "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "domain_events" ADD COLUMN "status" "enum_domain_events_status" DEFAULT 'pending' NOT NULL;
  ALTER TABLE "domain_events" ADD COLUMN "next_attempt_at" timestamp(3) with time zone DEFAULT now() NOT NULL;
  UPDATE "domain_events" SET "status"='delivered' WHERE "processed_at" IS NOT NULL;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "webhook_inbox_id" integer;
  CREATE UNIQUE INDEX "provider_external_event_id_idx" ON "webhook_inbox" USING btree ("provider","external_event_id");
  CREATE INDEX "webhook_inbox_status_idx" ON "webhook_inbox" USING btree ("status");
  CREATE INDEX "webhook_inbox_updated_at_idx" ON "webhook_inbox" USING btree ("updated_at");
  CREATE INDEX "webhook_inbox_created_at_idx" ON "webhook_inbox" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_webhook_inbox_fk" FOREIGN KEY ("webhook_inbox_id") REFERENCES "public"."webhook_inbox"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "domain_events_due_idx" ON "domain_events" USING btree ("next_attempt_at","id") WHERE "domain_events"."processed_at" IS NULL AND "domain_events"."status" IN ('pending','failed');
  CREATE INDEX "payload_locked_documents_rels_webhook_inbox_id_idx" ON "payload_locked_documents_rels" USING btree ("webhook_inbox_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "webhook_inbox_id";
  DROP TABLE "webhook_inbox";
  DROP INDEX "domain_events_due_idx";
  ALTER TABLE "domain_events" DROP COLUMN "status";
  ALTER TABLE "domain_events" DROP COLUMN "next_attempt_at";
  DROP TYPE "public"."enum_domain_events_status";
  DROP TYPE "public"."enum_webhook_inbox_status";`)
}
