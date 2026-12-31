import {type MigrateUpArgs,type MigrateDownArgs,sql} from '@payloadcms/db-postgres'
/** Archived offerings retain evidence without preventing the restored waitlist policy. */
export async function up({db}:MigrateUpArgs) {
 await db.execute(sql`CREATE OR REPLACE FUNCTION conversion_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF EXISTS(SELECT 1 FROM registration_offerings WHERE course_id=NEW.course_id AND state<>'archived') AND NEW.mode<>'closed' THEN RAISE EXCEPTION 'Use conversion registration authority'; END IF;
  RETURN NEW;
 END $$;`)
}
export async function down(args:MigrateDownArgs) {void args;throw new Error('Retain journey evidence; use forward recovery')}
