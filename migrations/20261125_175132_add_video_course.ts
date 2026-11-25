import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_courses_format" AS ENUM('document', 'video');
  ALTER TABLE "lessons" ALTER COLUMN "body" DROP NOT NULL;
  ALTER TABLE "courses" ADD COLUMN "format" "enum_courses_format" DEFAULT 'document' NOT NULL;
  ALTER TABLE "lessons" ADD COLUMN "youtube_url" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "lessons" ALTER COLUMN "body" SET NOT NULL;
  ALTER TABLE "courses" DROP COLUMN "format";
  ALTER TABLE "lessons" DROP COLUMN "youtube_url";
  DROP TYPE "public"."enum_courses_format";`)
}
