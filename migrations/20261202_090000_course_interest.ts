import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  CREATE TABLE "course_interest" (
    "id" serial PRIMARY KEY NOT NULL,
    "name" varchar NOT NULL,
    "email" varchar NOT NULL,
    "phone" varchar,
    "course_id" integer,
    "slug" varchar NOT NULL,
    "marketing_opt_in" boolean DEFAULT false NOT NULL,
    "marketing_wording_version" varchar DEFAULT '' NOT NULL,
    "marketing_wording" varchar DEFAULT '' NOT NULL,
    "source" varchar DEFAULT 'interest_form' NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "course_interest" ADD CONSTRAINT "course_interest_course_id_courses_id_fk"
    FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "course_interest_email_idx" ON "course_interest" USING btree ("email");
  CREATE INDEX "course_interest_course_idx" ON "course_interest" USING btree ("course_id");
  CREATE INDEX "course_interest_updated_at_idx" ON "course_interest" USING btree ("updated_at");
  CREATE INDEX "course_interest_created_at_idx" ON "course_interest" USING btree ("created_at");

  CREATE TABLE "course_interest_attempts" (
    "id" serial PRIMARY KEY NOT NULL,
    "ip" varchar NOT NULL,
    "email" varchar NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  CREATE INDEX "course_interest_attempts_created_at_idx" ON "course_interest_attempts" USING btree ("created_at");
  CREATE INDEX "course_interest_attempts_updated_at_idx" ON "course_interest_attempts" USING btree ("updated_at");
  CREATE INDEX "course_interest_attempts_ip_idx" ON "course_interest_attempts" USING btree ("ip");
  CREATE INDEX "course_interest_attempts_email_idx" ON "course_interest_attempts" USING btree ("email");
  CREATE INDEX "course_interest_attempts_ip_created_at_idx" ON "course_interest_attempts" USING btree ("ip", "created_at");
  CREATE INDEX "course_interest_attempts_email_created_at_idx" ON "course_interest_attempts" USING btree ("email", "created_at");

  ALTER TABLE "courses" ADD COLUMN "interest_form_open" boolean DEFAULT false NOT NULL;

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "course_interest_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "course_interest_attempts_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_course_interest_fk"
    FOREIGN KEY ("course_interest_id") REFERENCES "public"."course_interest"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_course_interest_attempts_fk"
    FOREIGN KEY ("course_interest_attempts_id") REFERENCES "public"."course_interest_attempts"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_course_interest_id_idx" ON "payload_locked_documents_rels" USING btree ("course_interest_id");
  CREATE INDEX "payload_locked_documents_rels_course_interest_attempts_id_idx" ON "payload_locked_documents_rels" USING btree ("course_interest_attempts_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_course_interest_attempts_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_course_interest_fk";
  DROP INDEX "payload_locked_documents_rels_course_interest_attempts_id_idx";
  DROP INDEX "payload_locked_documents_rels_course_interest_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "course_interest_attempts_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "course_interest_id";
  ALTER TABLE "courses" DROP COLUMN "interest_form_open";
  DROP TABLE "course_interest_attempts" CASCADE;
  DROP TABLE "course_interest" CASCADE;
  `)
}
