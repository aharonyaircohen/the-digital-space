import {type MigrateUpArgs,type MigrateDownArgs,sql} from '@payloadcms/db-postgres'
import {readGrowMakeSchema} from '../offering/sql-source.mjs'
export async function up({db}:MigrateUpArgs){await db.execute(sql.raw(await readGrowMakeSchema()))}
export async function down(args:MigrateDownArgs){void args /* Retain payment, consent and access evidence. */}
