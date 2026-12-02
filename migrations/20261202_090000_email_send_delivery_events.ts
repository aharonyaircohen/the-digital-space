import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "enum_email_sends_delivery_status" AS ENUM('delivered', 'soft_bounce', 'blocked', 'hard_bounce', 'invalid_email', 'spam', 'unsubscribed');
    ALTER TABLE "email_sends" ADD COLUMN "delivery_status" "enum_email_sends_delivery_status";
    ALTER TABLE "email_sends" ADD COLUMN "delivery_event_at" timestamp(3) with time zone;
  `)
}

export async function down({db}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "email_sends" DROP COLUMN "delivery_event_at";
    ALTER TABLE "email_sends" DROP COLUMN "delivery_status";
    DROP TYPE "enum_email_sends_delivery_status";
  `)
}
