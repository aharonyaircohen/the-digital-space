import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "courses" ADD COLUMN "catalog_format_label" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_status_label" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_button_label" varchar;
ALTER TABLE "courses" ADD COLUMN "catalog_image_credit" varchar;`)
}

export async function down({db}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "courses" DROP COLUMN "catalog_format_label";
ALTER TABLE "courses" DROP COLUMN "catalog_status_label";
ALTER TABLE "courses" DROP COLUMN "catalog_button_label";
ALTER TABLE "courses" DROP COLUMN "catalog_image_credit";`)
}
