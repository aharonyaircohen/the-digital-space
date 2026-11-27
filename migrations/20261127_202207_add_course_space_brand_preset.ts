import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "public"."enum_courses_space_brand_preset" AS ENUM (
      'platform-neutral', 'deep-green-ripple', 'indigo-lines'
    );
    ALTER TABLE "public"."courses" ADD COLUMN "space_brand_preset" "public"."enum_courses_space_brand_preset";
  `)
}

export async function down({db}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "public"."courses" DROP COLUMN "space_brand_preset";
    DROP TYPE "public"."enum_courses_space_brand_preset";
  `)
}
