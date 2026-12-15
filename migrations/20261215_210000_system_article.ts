import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'

export async function up({db}: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "site_systems" ADD COLUMN "article" varchar;
ALTER TABLE "_site_systems_v" ADD COLUMN "version_article" varchar;`)
}

export async function down({db}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`ALTER TABLE "site_systems" DROP COLUMN "article";
ALTER TABLE "_site_systems_v" DROP COLUMN "version_article";`)
}
