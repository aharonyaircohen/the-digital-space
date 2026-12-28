import {readFileSync} from 'node:fs'
import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
export async function up({db}: MigrateUpArgs) {
  await db.execute(sql.raw(readFileSync(new URL('../deployment/chronic-dehydration-76-backup.sql', import.meta.url), 'utf8')))
}
export async function down(args: MigrateDownArgs) {
  void args
  throw new Error('Course release backups retained; destructive rollback forbidden')
}
