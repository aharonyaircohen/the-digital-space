import {type MigrateUpArgs, type MigrateDownArgs, sql} from '@payloadcms/db-postgres'
import {waitlistChecks} from '../waitlist/constraints.ts'

const copyCheck = waitlistChecks.find(check => check.name === 'waitlist_config_copy')!.expression

export async function up({db}: MigrateUpArgs) {
  // One statement is atomic even outside Payload's enclosing migration transaction.
  // Lock and require the exact registration configuration before changing anything.
  await db.execute(sql.raw(`DO $$
  DECLARE target record; previous_command text;
  BEGIN
    SELECT c.id AS course_id, c.slug, c.title, cfg.id AS configuration_id,
      cfg.headline, cfg.cohort_label INTO STRICT target
    FROM courses c JOIN course_waitlist_configurations cfg ON cfg.course_id=c.id
    WHERE c.slug='masa-banishima' FOR UPDATE OF c, cfg;

    INSERT INTO course_release_backups(release_key,course_snapshot,lesson_snapshots)
    VALUES ('tasks114-masa-waitlist-headline-2026-12-29',
      jsonb_build_object('id',target.course_id,'slug',target.slug,'title',target.title,
        'configuration_id',target.configuration_id,'headline',target.headline,
        'cohort_label',target.cohort_label),'[]'::jsonb)
    ON CONFLICT(release_key) DO NOTHING;

    ALTER TABLE course_waitlist_configurations DROP CONSTRAINT waitlist_config_copy;
    ALTER TABLE course_waitlist_configurations ADD CONSTRAINT waitlist_config_copy CHECK(${copyCheck});
    previous_command := current_setting('waitlist.command',true);
    PERFORM set_config('waitlist.command','authorized',true);
    UPDATE course_waitlist_configurations SET headline='',cohort_label=NULL,
      revision=revision+1,updated_at=now()
    WHERE id=target.configuration_id AND course_id=target.course_id
      AND (headline IS DISTINCT FROM '' OR cohort_label IS NOT NULL);
    PERFORM set_config('waitlist.command',coalesce(previous_command,''),true);
  END $$;`))
}

export async function down(args: MigrateDownArgs) {
  void args
  // Forward-only: restoring the old minimum would reject intentional empty values
  // on any course. Keep the immutable backup for a separately reviewed restoration.
}
