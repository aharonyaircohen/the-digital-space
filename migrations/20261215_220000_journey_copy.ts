import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`CREATE TYPE "public"."enum_site_journeys_slug" AS ENUM('masa-banishima');
CREATE TYPE "public"."enum_site_journeys_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum__site_journeys_v_version_slug" AS ENUM('masa-banishima');
CREATE TYPE "public"."enum__site_journeys_v_version_status" AS ENUM('draft', 'published');
CREATE TABLE "site_journeys" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" "enum_site_journeys_slug",
	"copy" jsonb,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"_status" "enum_site_journeys_status" DEFAULT 'draft'
);

CREATE TABLE "_site_journeys_v" (
	"id" serial PRIMARY KEY NOT NULL,
	"parent_id" integer,
	"version_slug" "enum__site_journeys_v_version_slug",
	"version_copy" jsonb,
	"version_updated_at" timestamp(3) with time zone,
	"version_created_at" timestamp(3) with time zone,
	"version__status" "enum__site_journeys_v_version_status" DEFAULT 'draft',
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"latest" boolean
);

ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "site_journeys_id" integer;
ALTER TABLE "_site_journeys_v" ADD CONSTRAINT "_site_journeys_v_parent_id_site_journeys_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_journeys"("id") ON DELETE set null ON UPDATE no action;
CREATE UNIQUE INDEX "site_journeys_slug_idx" ON "site_journeys" USING btree ("slug");
CREATE INDEX "site_journeys_updated_at_idx" ON "site_journeys" USING btree ("updated_at");
CREATE INDEX "site_journeys_created_at_idx" ON "site_journeys" USING btree ("created_at");
CREATE INDEX "site_journeys__status_idx" ON "site_journeys" USING btree ("_status");
CREATE INDEX "_site_journeys_v_parent_idx" ON "_site_journeys_v" USING btree ("parent_id");
CREATE INDEX "_site_journeys_v_version_version_slug_idx" ON "_site_journeys_v" USING btree ("version_slug");
CREATE INDEX "_site_journeys_v_version_version_updated_at_idx" ON "_site_journeys_v" USING btree ("version_updated_at");
CREATE INDEX "_site_journeys_v_version_version_created_at_idx" ON "_site_journeys_v" USING btree ("version_created_at");
CREATE INDEX "_site_journeys_v_version_version__status_idx" ON "_site_journeys_v" USING btree ("version__status");
CREATE INDEX "_site_journeys_v_created_at_idx" ON "_site_journeys_v" USING btree ("created_at");
CREATE INDEX "_site_journeys_v_updated_at_idx" ON "_site_journeys_v" USING btree ("updated_at");
CREATE INDEX "_site_journeys_v_latest_idx" ON "_site_journeys_v" USING btree ("latest");
ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_site_journeys_fk" FOREIGN KEY ("site_journeys_id") REFERENCES "public"."site_journeys"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "payload_locked_documents_rels_site_journeys_id_idx" ON "payload_locked_documents_rels" USING btree ("site_journeys_id");`)
}

export async function down({db}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_site_journeys_fk";
ALTER TABLE "site_journeys" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_journeys_v" DISABLE ROW LEVEL SECURITY;
DROP TABLE "site_journeys" CASCADE;
DROP TABLE "_site_journeys_v" CASCADE;

DROP INDEX "payload_locked_documents_rels_site_journeys_id_idx";
ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "site_journeys_id";
DROP TYPE "public"."enum_site_journeys_slug";
DROP TYPE "public"."enum_site_journeys_status";
DROP TYPE "public"."enum__site_journeys_v_version_slug";
DROP TYPE "public"."enum__site_journeys_v_version_status";`)
}
