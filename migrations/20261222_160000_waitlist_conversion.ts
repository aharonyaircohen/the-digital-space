import {type MigrateUpArgs,type MigrateDownArgs,sql} from '@payloadcms/db-postgres'
import {readConversionSQL} from '../conversion/sql-source.mjs'
export async function up({db}:MigrateUpArgs) {await db.execute(sql.raw(await readConversionSQL()))}
export async function down(args:MigrateDownArgs) {void args;throw new Error('Conversion evidence retained. Disable feature flags; destructive rollback forbidden.')}
