import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TYPE "public"."enum_course_screenings_outcome" AS ENUM('passed', 'stopped');

  CREATE TABLE "course_screenings" (
    "id" serial PRIMARY KEY NOT NULL,
    "outcome" "enum_course_screenings_outcome" NOT NULL,
    "wording_version" varchar NOT NULL,
    "slug" varchar NOT NULL,
    "course_id" integer,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "course_screenings" ADD CONSTRAINT "course_screenings_course_id_courses_id_fk"
    FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "course_screenings_course_idx" ON "course_screenings" USING btree ("course_id");
  CREATE INDEX "course_screenings_updated_at_idx" ON "course_screenings" USING btree ("updated_at");
  CREATE INDEX "course_screenings_created_at_idx" ON "course_screenings" USING btree ("created_at");

  ALTER TABLE "course_consents" ADD COLUMN "screening_id" integer;
  ALTER TABLE "course_consents" ADD CONSTRAINT "course_consents_screening_id_course_screenings_id_fk"
    FOREIGN KEY ("screening_id") REFERENCES "public"."course_screenings"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "course_consents_screening_idx" ON "course_consents" USING btree ("screening_id");

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "course_screenings_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_course_screenings_fk"
    FOREIGN KEY ("course_screenings_id") REFERENCES "public"."course_screenings"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_course_screenings_id_idx" ON "payload_locked_documents_rels" USING btree ("course_screenings_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_course_screenings_fk";
  DROP INDEX "payload_locked_documents_rels_course_screenings_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "course_screenings_id";
  ALTER TABLE "course_consents" DROP CONSTRAINT "course_consents_screening_id_course_screenings_id_fk";
  DROP INDEX "course_consents_screening_idx";
  ALTER TABLE "course_consents" DROP COLUMN "screening_id";
  DROP TABLE "course_screenings" CASCADE;
  DROP TYPE "public"."enum_course_screenings_outcome";
  `)
}
