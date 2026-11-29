import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TYPE "enum_users_source" ADD VALUE IF NOT EXISTS 'coupon';
  `)
  await db.execute(sql`
  CREATE TABLE "coupons" (
    "id" serial PRIMARY KEY NOT NULL,
    "code" varchar NOT NULL,
    "course_id" integer NOT NULL,
    "max_uses" integer DEFAULT 1 NOT NULL,
    "uses" integer DEFAULT 0 NOT NULL,
    "active" boolean DEFAULT true,
    "expires_at" timestamp(3) with time zone,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "coupons" ADD CONSTRAINT "coupons_course_id_courses_id_fk"
    FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;
  CREATE UNIQUE INDEX "coupons_course_code_idx" ON "coupons" USING btree ("course_id", "code");
  CREATE INDEX "coupons_course_idx" ON "coupons" USING btree ("course_id");
  CREATE INDEX "coupons_updated_at_idx" ON "coupons" USING btree ("updated_at");
  CREATE INDEX "coupons_created_at_idx" ON "coupons" USING btree ("created_at");

  CREATE TABLE "coupon_redemptions" (
    "id" serial PRIMARY KEY NOT NULL,
    "coupon_id" integer NOT NULL,
    "course_id" integer NOT NULL,
    "email" varchar NOT NULL,
    "payment_id" integer,
    "user_id" integer,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_coupon_id_coupons_id_fk"
    FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_course_id_courses_id_fk"
    FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_payment_id_payments_id_fk"
    FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE UNIQUE INDEX "coupon_redemptions_course_email_idx" ON "coupon_redemptions" USING btree ("course_id", "email");
  CREATE INDEX "coupon_redemptions_coupon_idx" ON "coupon_redemptions" USING btree ("coupon_id");
  CREATE INDEX "coupon_redemptions_course_idx" ON "coupon_redemptions" USING btree ("course_id");
  CREATE INDEX "coupon_redemptions_email_idx" ON "coupon_redemptions" USING btree ("email");
  CREATE INDEX "coupon_redemptions_updated_at_idx" ON "coupon_redemptions" USING btree ("updated_at");
  CREATE INDEX "coupon_redemptions_created_at_idx" ON "coupon_redemptions" USING btree ("created_at");

  CREATE TABLE "coupon_guesses" (
    "id" serial PRIMARY KEY NOT NULL,
    "ip" varchar NOT NULL,
    "email" varchar NOT NULL,
    "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  CREATE INDEX "coupon_guesses_created_at_idx" ON "coupon_guesses" USING btree ("created_at");
  CREATE INDEX "coupon_guesses_updated_at_idx" ON "coupon_guesses" USING btree ("updated_at");
  CREATE INDEX "coupon_guesses_ip_idx" ON "coupon_guesses" USING btree ("ip");
  CREATE INDEX "coupon_guesses_email_idx" ON "coupon_guesses" USING btree ("email");
  CREATE INDEX "coupon_guesses_ip_created_at_idx" ON "coupon_guesses" USING btree ("ip", "created_at");
  CREATE INDEX "coupon_guesses_email_created_at_idx" ON "coupon_guesses" USING btree ("email", "created_at");

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "coupons_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "coupon_redemptions_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "coupon_guesses_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_coupons_fk"
    FOREIGN KEY ("coupons_id") REFERENCES "public"."coupons"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_coupon_redemptions_fk"
    FOREIGN KEY ("coupon_redemptions_id") REFERENCES "public"."coupon_redemptions"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_coupon_guesses_fk"
    FOREIGN KEY ("coupon_guesses_id") REFERENCES "public"."coupon_guesses"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_coupons_id_idx" ON "payload_locked_documents_rels" USING btree ("coupons_id");
  CREATE INDEX "payload_locked_documents_rels_coupon_redemptions_id_idx" ON "payload_locked_documents_rels" USING btree ("coupon_redemptions_id");
  CREATE INDEX "payload_locked_documents_rels_coupon_guesses_id_idx" ON "payload_locked_documents_rels" USING btree ("coupon_guesses_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // Keep the additive enum value so rollback preserves existing learner sources.
  await db.execute(sql`
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_coupon_guesses_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_coupon_redemptions_fk";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_coupons_fk";
  DROP INDEX "payload_locked_documents_rels_coupon_guesses_id_idx";
  DROP INDEX "payload_locked_documents_rels_coupon_redemptions_id_idx";
  DROP INDEX "payload_locked_documents_rels_coupons_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "coupon_guesses_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "coupon_redemptions_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "coupons_id";
  DROP TABLE "coupon_guesses" CASCADE;
  DROP TABLE "coupon_redemptions" CASCADE;
  DROP TABLE "coupons" CASCADE;
  `)
}
