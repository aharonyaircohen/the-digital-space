import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`CREATE TYPE "public"."enum_site_pages_sections_type" AS ENUM('hero', 'cards', 'steps', 'stats', 'faq', 'cta', 'richText');
CREATE TYPE "public"."enum_site_pages_sections_signup_topic" AS ENUM('space', 'water');
CREATE TYPE "public"."enum_site_pages_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum__site_pages_v_version_sections_type" AS ENUM('hero', 'cards', 'steps', 'stats', 'faq', 'cta', 'richText');
CREATE TYPE "public"."enum__site_pages_v_version_sections_signup_topic" AS ENUM('space', 'water');
CREATE TYPE "public"."enum__site_pages_v_version_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum_site_menus_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum__site_menus_v_version_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum_site_systems_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum__site_systems_v_version_status" AS ENUM('draft', 'published');
CREATE TYPE "public"."enum_courses_catalog_status" AS ENUM('open', 'upcoming', 'closed');
CREATE TABLE "site_pages_sections_entries" (
	"_order" integer NOT NULL,
	"_parent_id" varchar NOT NULL,
	"id" varchar PRIMARY KEY NOT NULL,
	"title" varchar,
	"body" varchar,
	"href" varchar,
	"link_label" varchar,
	"image" varchar,
	"image_alt" varchar,
	"image_credit" varchar,
	"icon" varchar,
	"before" numeric,
	"after" numeric
);

CREATE TABLE "site_pages_sections" (
	"_order" integer NOT NULL,
	"_parent_id" integer NOT NULL,
	"id" varchar PRIMARY KEY NOT NULL,
	"type" "enum_site_pages_sections_type",
	"anchor" varchar,
	"eyebrow" varchar,
	"title" varchar,
	"body" varchar,
	"image" varchar,
	"image_alt" varchar,
	"image_credit" varchar,
	"primary_label" varchar,
	"primary_href" varchar,
	"secondary_label" varchar,
	"secondary_href" varchar,
	"note" varchar,
	"signup_enabled" boolean DEFAULT false,
	"signup_topic" "enum_site_pages_sections_signup_topic",
	"signup_name_label" varchar,
	"signup_email_label" varchar,
	"signup_consent_label" varchar,
	"signup_submit_label" varchar,
	"signup_success_message" varchar,
	"signup_error_message" varchar
);

CREATE TABLE "site_pages" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar,
	"path" varchar,
	"seo_title" varchar,
	"seo_description" varchar,
	"seo_image" varchar,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"_status" "enum_site_pages_status" DEFAULT 'draft'
);

CREATE TABLE "_site_pages_v_version_sections_entries" (
	"_order" integer NOT NULL,
	"_parent_id" integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar,
	"body" varchar,
	"href" varchar,
	"link_label" varchar,
	"image" varchar,
	"image_alt" varchar,
	"image_credit" varchar,
	"icon" varchar,
	"before" numeric,
	"after" numeric,
	"_uuid" varchar
);

CREATE TABLE "_site_pages_v_version_sections" (
	"_order" integer NOT NULL,
	"_parent_id" integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"type" "enum__site_pages_v_version_sections_type",
	"anchor" varchar,
	"eyebrow" varchar,
	"title" varchar,
	"body" varchar,
	"image" varchar,
	"image_alt" varchar,
	"image_credit" varchar,
	"primary_label" varchar,
	"primary_href" varchar,
	"secondary_label" varchar,
	"secondary_href" varchar,
	"note" varchar,
	"signup_enabled" boolean DEFAULT false,
	"signup_topic" "enum__site_pages_v_version_sections_signup_topic",
	"signup_name_label" varchar,
	"signup_email_label" varchar,
	"signup_consent_label" varchar,
	"signup_submit_label" varchar,
	"signup_success_message" varchar,
	"signup_error_message" varchar,
	"_uuid" varchar
);

CREATE TABLE "_site_pages_v" (
	"id" serial PRIMARY KEY NOT NULL,
	"parent_id" integer,
	"version_title" varchar,
	"version_path" varchar,
	"version_seo_title" varchar,
	"version_seo_description" varchar,
	"version_seo_image" varchar,
	"version_updated_at" timestamp(3) with time zone,
	"version_created_at" timestamp(3) with time zone,
	"version__status" "enum__site_pages_v_version_status" DEFAULT 'draft',
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"latest" boolean
);

CREATE TABLE "site_menus_links" (
	"_order" integer NOT NULL,
	"_parent_id" integer NOT NULL,
	"id" varchar PRIMARY KEY NOT NULL,
	"label" varchar,
	"href" varchar
);

CREATE TABLE "site_menus" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar,
	"key" varchar,
	"footer_title" varchar,
	"footer_text" varchar,
	"copyright" varchar,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"_status" "enum_site_menus_status" DEFAULT 'draft'
);

CREATE TABLE "_site_menus_v_version_links" (
	"_order" integer NOT NULL,
	"_parent_id" integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"label" varchar,
	"href" varchar,
	"_uuid" varchar
);

CREATE TABLE "_site_menus_v" (
	"id" serial PRIMARY KEY NOT NULL,
	"parent_id" integer,
	"version_title" varchar,
	"version_key" varchar,
	"version_footer_title" varchar,
	"version_footer_text" varchar,
	"version_copyright" varchar,
	"version_updated_at" timestamp(3) with time zone,
	"version_created_at" timestamp(3) with time zone,
	"version__status" "enum__site_menus_v_version_status" DEFAULT 'draft',
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"latest" boolean
);

CREATE TABLE "site_systems" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar,
	"slug" varchar,
	"description" varchar,
	"image" varchar,
	"image_alt" varchar,
	"href" varchar,
	"seo_title" varchar,
	"seo_description" varchar,
	"seo_image" varchar,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"_status" "enum_site_systems_status" DEFAULT 'draft'
);

CREATE TABLE "_site_systems_v" (
	"id" serial PRIMARY KEY NOT NULL,
	"parent_id" integer,
	"version_title" varchar,
	"version_slug" varchar,
	"version_description" varchar,
	"version_image" varchar,
	"version_image_alt" varchar,
	"version_href" varchar,
	"version_seo_title" varchar,
	"version_seo_description" varchar,
	"version_seo_image" varchar,
	"version_updated_at" timestamp(3) with time zone,
	"version_created_at" timestamp(3) with time zone,
	"version__status" "enum__site_systems_v_version_status" DEFAULT 'draft',
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"latest" boolean
);

ALTER TABLE "courses" ADD COLUMN "catalog_listed" boolean;
ALTER TABLE "courses" ADD COLUMN "catalog_status" "enum_courses_catalog_status";
ALTER TABLE "courses" ADD COLUMN "catalog_title" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_description" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_image" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_image_alt" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_href" varchar;
ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "site_pages_id" integer;
ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "site_menus_id" integer;
ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "site_systems_id" integer;
ALTER TABLE "site_pages_sections_entries" ADD CONSTRAINT "site_pages_sections_entries_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."site_pages_sections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "site_pages_sections" ADD CONSTRAINT "site_pages_sections_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."site_pages"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "_site_pages_v_version_sections_entries" ADD CONSTRAINT "_site_pages_v_version_sections_entries_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_pages_v_version_sections"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "_site_pages_v_version_sections" ADD CONSTRAINT "_site_pages_v_version_sections_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_pages_v"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "_site_pages_v" ADD CONSTRAINT "_site_pages_v_parent_id_site_pages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_pages"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "site_menus_links" ADD CONSTRAINT "site_menus_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."site_menus"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "_site_menus_v_version_links" ADD CONSTRAINT "_site_menus_v_version_links_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_site_menus_v"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "_site_menus_v" ADD CONSTRAINT "_site_menus_v_parent_id_site_menus_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_menus"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "_site_systems_v" ADD CONSTRAINT "_site_systems_v_parent_id_site_systems_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_systems"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX "site_pages_sections_entries_order_idx" ON "site_pages_sections_entries" USING btree ("_order");
CREATE INDEX "site_pages_sections_entries_parent_id_idx" ON "site_pages_sections_entries" USING btree ("_parent_id");
CREATE INDEX "site_pages_sections_order_idx" ON "site_pages_sections" USING btree ("_order");
CREATE INDEX "site_pages_sections_parent_id_idx" ON "site_pages_sections" USING btree ("_parent_id");
CREATE UNIQUE INDEX "site_pages_path_idx" ON "site_pages" USING btree ("path");
CREATE INDEX "site_pages_updated_at_idx" ON "site_pages" USING btree ("updated_at");
CREATE INDEX "site_pages_created_at_idx" ON "site_pages" USING btree ("created_at");
CREATE INDEX "site_pages__status_idx" ON "site_pages" USING btree ("_status");
CREATE INDEX "_site_pages_v_version_sections_entries_order_idx" ON "_site_pages_v_version_sections_entries" USING btree ("_order");
CREATE INDEX "_site_pages_v_version_sections_entries_parent_id_idx" ON "_site_pages_v_version_sections_entries" USING btree ("_parent_id");
CREATE INDEX "_site_pages_v_version_sections_order_idx" ON "_site_pages_v_version_sections" USING btree ("_order");
CREATE INDEX "_site_pages_v_version_sections_parent_id_idx" ON "_site_pages_v_version_sections" USING btree ("_parent_id");
CREATE INDEX "_site_pages_v_parent_idx" ON "_site_pages_v" USING btree ("parent_id");
CREATE INDEX "_site_pages_v_version_version_path_idx" ON "_site_pages_v" USING btree ("version_path");
CREATE INDEX "_site_pages_v_version_version_updated_at_idx" ON "_site_pages_v" USING btree ("version_updated_at");
CREATE INDEX "_site_pages_v_version_version_created_at_idx" ON "_site_pages_v" USING btree ("version_created_at");
CREATE INDEX "_site_pages_v_version_version__status_idx" ON "_site_pages_v" USING btree ("version__status");
CREATE INDEX "_site_pages_v_created_at_idx" ON "_site_pages_v" USING btree ("created_at");
CREATE INDEX "_site_pages_v_updated_at_idx" ON "_site_pages_v" USING btree ("updated_at");
CREATE INDEX "_site_pages_v_latest_idx" ON "_site_pages_v" USING btree ("latest");
CREATE INDEX "site_menus_links_order_idx" ON "site_menus_links" USING btree ("_order");
CREATE INDEX "site_menus_links_parent_id_idx" ON "site_menus_links" USING btree ("_parent_id");
CREATE UNIQUE INDEX "site_menus_key_idx" ON "site_menus" USING btree ("key");
CREATE INDEX "site_menus_updated_at_idx" ON "site_menus" USING btree ("updated_at");
CREATE INDEX "site_menus_created_at_idx" ON "site_menus" USING btree ("created_at");
CREATE INDEX "site_menus__status_idx" ON "site_menus" USING btree ("_status");
CREATE INDEX "_site_menus_v_version_links_order_idx" ON "_site_menus_v_version_links" USING btree ("_order");
CREATE INDEX "_site_menus_v_version_links_parent_id_idx" ON "_site_menus_v_version_links" USING btree ("_parent_id");
CREATE INDEX "_site_menus_v_parent_idx" ON "_site_menus_v" USING btree ("parent_id");
CREATE INDEX "_site_menus_v_version_version_key_idx" ON "_site_menus_v" USING btree ("version_key");
CREATE INDEX "_site_menus_v_version_version_updated_at_idx" ON "_site_menus_v" USING btree ("version_updated_at");
CREATE INDEX "_site_menus_v_version_version_created_at_idx" ON "_site_menus_v" USING btree ("version_created_at");
CREATE INDEX "_site_menus_v_version_version__status_idx" ON "_site_menus_v" USING btree ("version__status");
CREATE INDEX "_site_menus_v_created_at_idx" ON "_site_menus_v" USING btree ("created_at");
CREATE INDEX "_site_menus_v_updated_at_idx" ON "_site_menus_v" USING btree ("updated_at");
CREATE INDEX "_site_menus_v_latest_idx" ON "_site_menus_v" USING btree ("latest");
CREATE UNIQUE INDEX "site_systems_slug_idx" ON "site_systems" USING btree ("slug");
CREATE INDEX "site_systems_updated_at_idx" ON "site_systems" USING btree ("updated_at");
CREATE INDEX "site_systems_created_at_idx" ON "site_systems" USING btree ("created_at");
CREATE INDEX "site_systems__status_idx" ON "site_systems" USING btree ("_status");
CREATE INDEX "_site_systems_v_parent_idx" ON "_site_systems_v" USING btree ("parent_id");
CREATE INDEX "_site_systems_v_version_version_slug_idx" ON "_site_systems_v" USING btree ("version_slug");
CREATE INDEX "_site_systems_v_version_version_updated_at_idx" ON "_site_systems_v" USING btree ("version_updated_at");
CREATE INDEX "_site_systems_v_version_version_created_at_idx" ON "_site_systems_v" USING btree ("version_created_at");
CREATE INDEX "_site_systems_v_version_version__status_idx" ON "_site_systems_v" USING btree ("version__status");
CREATE INDEX "_site_systems_v_created_at_idx" ON "_site_systems_v" USING btree ("created_at");
CREATE INDEX "_site_systems_v_updated_at_idx" ON "_site_systems_v" USING btree ("updated_at");
CREATE INDEX "_site_systems_v_latest_idx" ON "_site_systems_v" USING btree ("latest");
ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_site_pages_fk" FOREIGN KEY ("site_pages_id") REFERENCES "public"."site_pages"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_site_menus_fk" FOREIGN KEY ("site_menus_id") REFERENCES "public"."site_menus"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_site_systems_fk" FOREIGN KEY ("site_systems_id") REFERENCES "public"."site_systems"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "payload_locked_documents_rels_site_pages_id_idx" ON "payload_locked_documents_rels" USING btree ("site_pages_id");
CREATE INDEX "payload_locked_documents_rels_site_menus_id_idx" ON "payload_locked_documents_rels" USING btree ("site_menus_id");
CREATE INDEX "payload_locked_documents_rels_site_systems_id_idx" ON "payload_locked_documents_rels" USING btree ("site_systems_id");`)
}

export async function down({db}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "site_pages_sections_entries" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "site_pages_sections" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "site_pages" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_pages_v_version_sections_entries" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_pages_v_version_sections" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_pages_v" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "site_menus_links" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "site_menus" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_menus_v_version_links" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_menus_v" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "site_systems" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "_site_systems_v" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_site_pages_fk";
ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_site_menus_fk";
ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_site_systems_fk";
DROP TABLE "site_pages_sections_entries" CASCADE;
DROP TABLE "site_pages_sections" CASCADE;
DROP TABLE "site_pages" CASCADE;
DROP TABLE "_site_pages_v_version_sections_entries" CASCADE;
DROP TABLE "_site_pages_v_version_sections" CASCADE;
DROP TABLE "_site_pages_v" CASCADE;
DROP TABLE "site_menus_links" CASCADE;
DROP TABLE "site_menus" CASCADE;
DROP TABLE "_site_menus_v_version_links" CASCADE;
DROP TABLE "_site_menus_v" CASCADE;
DROP TABLE "site_systems" CASCADE;
DROP TABLE "_site_systems_v" CASCADE;



DROP INDEX "payload_locked_documents_rels_site_pages_id_idx";
DROP INDEX "payload_locked_documents_rels_site_menus_id_idx";
DROP INDEX "payload_locked_documents_rels_site_systems_id_idx";
ALTER TABLE "courses" DROP COLUMN "catalog_listed";
ALTER TABLE "courses" DROP COLUMN "catalog_status";
ALTER TABLE "courses" DROP COLUMN "catalog_title";
ALTER TABLE "courses" DROP COLUMN "catalog_description";
ALTER TABLE "courses" DROP COLUMN "catalog_image";
ALTER TABLE "courses" DROP COLUMN "catalog_image_alt";
ALTER TABLE "courses" DROP COLUMN "catalog_href";
ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "site_pages_id";
ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "site_menus_id";
ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "site_systems_id";
DROP TYPE "public"."enum_site_pages_sections_type";
DROP TYPE "public"."enum_site_pages_sections_signup_topic";
DROP TYPE "public"."enum_site_pages_status";
DROP TYPE "public"."enum__site_pages_v_version_sections_type";
DROP TYPE "public"."enum__site_pages_v_version_sections_signup_topic";
DROP TYPE "public"."enum__site_pages_v_version_status";
DROP TYPE "public"."enum_site_menus_status";
DROP TYPE "public"."enum__site_menus_v_version_status";
DROP TYPE "public"."enum_site_systems_status";
DROP TYPE "public"."enum__site_systems_v_version_status";
DROP TYPE "public"."enum_courses_catalog_status";`)
}
