import {sql, type MigrateUpArgs, type MigrateDownArgs} from '@payloadcms/db-postgres'
export async function up({db}: MigrateUpArgs) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS article_media_bytes (filename text PRIMARY KEY, bytes bytea NOT NULL)`)
}
export async function down({db}: MigrateDownArgs) {
  await db.execute(sql`DROP TABLE article_media_bytes`)
}
