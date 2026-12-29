import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {masaSlug} from '../waitlist/masa-copy'

export async function up({db}: MigrateUpArgs) {
  await db.execute(sql`ALTER TABLE courses ADD COLUMN IF NOT EXISTS schedule_payment_requires_dates boolean DEFAULT false`)
  // Data configuration only: domain and catalog behavior never inspect this slug.
  await db.execute(sql`UPDATE courses SET schedule_payment_requires_dates=true WHERE slug=${masaSlug}`)
}
export async function down(args: MigrateDownArgs) {
  void args
  // Preserve data and the fail-closed setting. Rollback must not silently open checkout.
}
