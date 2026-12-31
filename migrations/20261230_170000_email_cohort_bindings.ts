import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {masaOperationsSQL} from '../emails/readiness/operations-schema'
import {cohortBindingsSQL} from '../emails/readiness/bindings'
export async function up({db}: MigrateUpArgs) {await db.execute(sql.raw(cohortBindingsSQL + masaOperationsSQL))}
export async function down(args: MigrateDownArgs) {void args /* Retain cohort identity and delivery history on rollback. */}
