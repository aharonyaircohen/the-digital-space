import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "course_consents" (
    "id" serial PRIMARY KEY NOT NULL,
    "first_name" varchar NOT NULL,
    "last_name" varchar NOT NULL,
    "email" varchar NOT NULL,
    "phone" varchar,
    "course_id" integer,
    "slug" varchar NOT NULL,
    "wording_version" varchar NOT NULL,
    "wording" varchar NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "course_consents" ADD CONSTRAINT "course_consents_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "course_consents_email_idx" ON "course_consents" USING btree ("email");
  CREATE INDEX "course_consents_course_idx" ON "course_consents" USING btree ("course_id");
  CREATE INDEX "course_consents_updated_at_idx" ON "course_consents" USING btree ("updated_at");
  CREATE INDEX "course_consents_created_at_idx" ON "course_consents" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "course_consents_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_course_consents_fk" FOREIGN KEY ("course_consents_id") REFERENCES "public"."course_consents"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_course_consents_id_idx" ON "payload_locked_documents_rels" USING btree ("course_consents_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_course_consents_fk";
  DROP INDEX "payload_locked_documents_rels_course_consents_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "course_consents_id";
  DROP TABLE "course_consents" CASCADE;
  `)
}
