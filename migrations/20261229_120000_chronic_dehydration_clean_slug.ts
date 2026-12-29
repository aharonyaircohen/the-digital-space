import {readFileSync} from 'node:fs'
import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
export async function up({db}: MigrateUpArgs) {
  await db.execute(sql.raw(readFileSync(new URL('../deployment/chronic-dehydration-clean-slug.sql', import.meta.url), 'utf8')))
}
export async function down(args: MigrateDownArgs) {
  void args
  throw new Error('Clean course slug retained; rollback requires a separately approved data migration')
}
