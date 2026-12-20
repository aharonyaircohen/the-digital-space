import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {readOfferingSQL} from '../offering/sql-source.mjs'
export async function up({db}: MigrateUpArgs) {await db.execute(sql.raw(await readOfferingSQL()))}
export async function down(args: MigrateDownArgs) {
 void args
 throw new Error('Retained checkout evidence: rollback with OFFERING_CHECKOUT_CLOSED=true; destructive down forbidden')
}
