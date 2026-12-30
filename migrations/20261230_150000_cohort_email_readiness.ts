import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {readinessSchemaSQL} from '../emails/readiness/schema'
export async function up({db}: MigrateUpArgs) {await db.execute(sql.raw(readinessSchemaSQL))}
export async function down(args: MigrateDownArgs) {void args /* Retain readiness evidence; rollback never reauthorizes delivery. */}
