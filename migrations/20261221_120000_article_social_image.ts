import {sql,type MigrateUpArgs} from '@payloadcms/db-postgres'
// Additive optional SEO override; existing article heroes and versions are retained.
export async function up({db}: MigrateUpArgs) {
  await db.execute(sql`ALTER TABLE site_articles ADD COLUMN IF NOT EXISTS seo_image varchar;
    ALTER TABLE _site_articles_v ADD COLUMN IF NOT EXISTS version_seo_image varchar;`)
}
export async function down() {
  throw new Error('Article social image rollback requires a reviewed forward migration; stored editorial values must be retained.')
}
