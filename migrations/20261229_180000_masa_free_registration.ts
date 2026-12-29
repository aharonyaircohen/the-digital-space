import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {masaRegistrationSeedSQL} from '../waitlist/masa-seed'
export async function up({db}: MigrateUpArgs) {await db.execute(sql.raw(masaRegistrationSeedSQL()))}
export async function down(args: MigrateDownArgs) {
  void args
  // Retain optional metadata, copy and all registrants. Closing the feature is
  // the rollback; dropping columns or restoring unknown prior copy loses data.
}
