import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_site_articles_topic" AS ENUM('מים', 'תודעה', 'תזונה', 'בריאות');
  CREATE TYPE "public"."enum_site_articles_status" AS ENUM('draft', 'published');
  CREATE TYPE "public"."enum__site_articles_v_version_topic" AS ENUM('מים', 'תודעה', 'תזונה', 'בריאות');
  CREATE TYPE "public"."enum__site_articles_v_version_status" AS ENUM('draft', 'published');
  CREATE TABLE "site_articles" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"source_id" numeric,
  	"title" varchar,
  	"topic" "enum_site_articles_topic",
  	"published_at" timestamp(3) with time zone,
  	"body" varchar,
  	"hero_id" integer,
  	"assets" jsonb,
  	"seo_title" varchar,
  	"seo_description" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "enum_site_articles_status" DEFAULT 'draft'
  );
  
  CREATE TABLE "_site_articles_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_source_id" numeric,
  	"version_title" varchar,
  	"version_topic" "enum__site_articles_v_version_topic",
  	"version_published_at" timestamp(3) with time zone,
  	"version_body" varchar,
  	"version_hero_id" integer,
  	"version_assets" jsonb,
  	"version_seo_title" varchar,
  	"version_seo_description" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "enum__site_articles_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"latest" boolean
  );
  
  CREATE TABLE "site_article_media" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"source_key" varchar NOT NULL,
  	"source_hash" varchar,
  	"prefix" varchar DEFAULT 'articles',
  	"_objectkey" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"url" varchar,
  	"thumbnail_u_r_l" varchar,
  	"filename" varchar,
  	"mime_type" varchar,
  	"filesize" numeric,
  	"width" numeric,
  	"height" numeric,
  	"focal_x" numeric,
  	"focal_y" numeric
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "site_articles_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "site_article_media_id" integer;
  ALTER TABLE "site_articles" ADD CONSTRAINT "site_articles_hero_id_site_article_media_id_fk" FOREIGN KEY ("hero_id") REFERENCES "public"."site_article_media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_site_articles_v" ADD CONSTRAINT "_site_articles_v_parent_id_site_articles_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_articles"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_site_articles_v" ADD CONSTRAINT "_site_articles_v_version_hero_id_site_article_media_id_fk" FOREIGN KEY ("version_hero_id") REFERENCES "public"."site_article_media"("id") ON DELETE set null ON UPDATE no action;
  CREATE UNIQUE INDEX "site_articles_source_id_idx" ON "site_articles" USING btree ("source_id");
  CREATE INDEX "site_articles_hero_idx" ON "site_articles" USING btree ("hero_id");
  CREATE INDEX "site_articles_updated_at_idx" ON "site_articles" USING btree ("updated_at");
  CREATE INDEX "site_articles_created_at_idx" ON "site_articles" USING btree ("created_at");
  CREATE INDEX "site_articles__status_idx" ON "site_articles" USING btree ("_status");
  CREATE INDEX "_site_articles_v_parent_idx" ON "_site_articles_v" USING btree ("parent_id");
  CREATE INDEX "_site_articles_v_version_version_source_id_idx" ON "_site_articles_v" USING btree ("version_source_id");
  CREATE INDEX "_site_articles_v_version_version_hero_idx" ON "_site_articles_v" USING btree ("version_hero_id");
  CREATE INDEX "_site_articles_v_version_version_updated_at_idx" ON "_site_articles_v" USING btree ("version_updated_at");
  CREATE INDEX "_site_articles_v_version_version_created_at_idx" ON "_site_articles_v" USING btree ("version_created_at");
  CREATE INDEX "_site_articles_v_version_version__status_idx" ON "_site_articles_v" USING btree ("version__status");
  CREATE INDEX "_site_articles_v_created_at_idx" ON "_site_articles_v" USING btree ("created_at");
  CREATE INDEX "_site_articles_v_updated_at_idx" ON "_site_articles_v" USING btree ("updated_at");
  CREATE INDEX "_site_articles_v_latest_idx" ON "_site_articles_v" USING btree ("latest");
  CREATE UNIQUE INDEX "site_article_media_source_key_idx" ON "site_article_media" USING btree ("source_key");
  CREATE INDEX "site_article_media_updated_at_idx" ON "site_article_media" USING btree ("updated_at");
  CREATE INDEX "site_article_media_created_at_idx" ON "site_article_media" USING btree ("created_at");
  CREATE UNIQUE INDEX "site_article_media_filename_idx" ON "site_article_media" USING btree ("filename");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_site_articles_fk" FOREIGN KEY ("site_articles_id") REFERENCES "public"."site_articles"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_site_article_media_fk" FOREIGN KEY ("site_article_media_id") REFERENCES "public"."site_article_media"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_site_articles_id_idx" ON "payload_locked_documents_rels" USING btree ("site_articles_id");
  CREATE INDEX "payload_locked_documents_rels_site_article_media_id_idx" ON "payload_locked_documents_rels" USING btree ("site_article_media_id");`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_site_articles_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_site_article_media_fk";
   ALTER TABLE "site_articles" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_site_articles_v" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "site_article_media" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "site_articles" CASCADE;
  DROP TABLE "_site_articles_v" CASCADE;
  DROP TABLE "site_article_media" CASCADE;

  

  
  DROP INDEX "payload_locked_documents_rels_site_articles_id_idx";
  DROP INDEX "payload_locked_documents_rels_site_article_media_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "site_articles_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "site_article_media_id";
  DROP TYPE "public"."enum_site_articles_topic";
  DROP TYPE "public"."enum_site_articles_status";
  DROP TYPE "public"."enum__site_articles_v_version_topic";
  DROP TYPE "public"."enum__site_articles_v_version_status";`)
}
