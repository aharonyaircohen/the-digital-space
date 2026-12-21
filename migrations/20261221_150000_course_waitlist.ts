import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {readWaitlistSQL} from '../waitlist/sql-source.mjs'
export async function up({db}: MigrateUpArgs) {await db.execute(sql.raw(await readWaitlistSQL()))}
export async function down(args: MigrateDownArgs) {
  void args
  throw new Error('Waitlist evidence retained: disable WAITLIST_ENABLED; destructive rollback forbidden')
}
