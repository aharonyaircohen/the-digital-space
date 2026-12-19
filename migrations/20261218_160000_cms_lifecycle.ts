import {sql, type MigrateUpArgs} from '@payloadcms/db-postgres'
import {protectedTables, retentionSQL} from '../cms/protections.ts'
export async function up({db}: MigrateUpArgs) {
  for (const table of protectedTables) {
    await db.execute(sql.raw(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS archived_at timestamptz, ADD COLUMN IF NOT EXISTS archived_by_id integer REFERENCES users(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS archive_reason varchar(1000);
      CREATE INDEX IF NOT EXISTS "${table}_archived_at_idx" ON "${table}" (archived_at);`))
    if (table.startsWith('site_') && table !== 'site_article_media') {
      await db.execute(sql.raw(`ALTER TABLE "_${table}_v" ADD COLUMN IF NOT EXISTS version_archived_at timestamptz, ADD COLUMN IF NOT EXISTS version_archived_by_id integer REFERENCES users(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS version_archive_reason varchar(1000);
        CREATE INDEX IF NOT EXISTS "_${table}_v_version_archived_at_idx" ON "_${table}_v" (version_archived_at);`))
    }
  }
  await db.execute(sql.raw(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS registration_paused boolean NOT NULL DEFAULT false;
    ALTER TABLE media ADD COLUMN IF NOT EXISTS unlisted boolean NOT NULL DEFAULT false;
    ALTER TABLE site_article_media ADD COLUMN IF NOT EXISTS unlisted boolean NOT NULL DEFAULT false;`))
  await db.execute(sql.raw(retentionSQL))
}
// Retention is intentionally irreversible: rollback readers, never drop evidence.
export async function down() {}
