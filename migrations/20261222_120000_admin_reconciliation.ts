import {approvedManifestConstraintSQL} from '../offering/approved-manifest-constraints'
import {readApprovedManifestSQL} from '../offering/sql-source.mjs'
import {sql,type MigrateUpArgs} from '@payloadcms/db-postgres'
export async function up({db}:MigrateUpArgs) {
  await db.execute(sql.raw(await readApprovedManifestSQL()))
  await db.execute(sql.raw(approvedManifestConstraintSQL))
}
export async function down() {
  // Retained approval evidence cannot be removed by a rollback.
  throw new Error('Disable the Admin action to roll back; retained offering evidence must remain.')
}
