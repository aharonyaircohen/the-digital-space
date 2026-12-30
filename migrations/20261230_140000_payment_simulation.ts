import {type MigrateUpArgs,type MigrateDownArgs,sql} from '@payloadcms/db-postgres'
import {simulationSchemaSQL} from '../simulation/schema'
export async function up({db}:MigrateUpArgs){await db.execute(sql.raw(simulationSchemaSQL))}
export async function down(args:MigrateDownArgs){void args /* Retain payment audit evidence. */}
