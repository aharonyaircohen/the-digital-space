// Test-only prerequisite injection: retain the real native fresh migration path.
import assert from 'node:assert/strict'
import {lookup} from 'node:dns/promises'
import {sql} from '@payloadcms/db-postgres'

const database = new URL(process.env.DATABASE_URL || '')
assert.equal(database.hostname, 'dpg-bootstrapproof-a')
assert.equal(database.port, '55475')
assert.equal(database.pathname, '/bootstrap_startup')
assert.equal(database.username, 'cms_owner')
assert.equal(database.search, '')
assert.equal(database.hash, '')
assert.equal((await lookup(database.hostname)).address, '127.0.0.1')
assert.equal(process.env.APP_ENV, 'staging')
assert.equal(process.env.NODE_ENV, 'production')
assert.equal(process.env.EMAIL_SENDING_ENABLED, 'false')
assert.equal(process.env.RENDER_EXTERNAL_HOSTNAME, 'bootstrap-proof.onrender.com')
assert.ok(process.argv[1]?.endsWith('/staging/migrate-render.ts'))

const {migrations} = await import('../migrations')
const targets = migrations.filter(m => m.name === '20261229_210000_masa_waitlist_no_headline')
assert.equal(targets.length, 1)
const migration = targets[0]
const originalUp = migration.up
migration.up = async args => {
  // Runs only when the real runner reaches this pending migration, inside its
  // transaction. Plain INSERT refuses collisions; never adopt existing content.
  await args.db.execute(sql`DO $$
    DECLARE fixture_id integer; previous_command text;
    BEGIN
      IF current_database() <> 'bootstrap_startup' OR current_user <> 'cms_owner'
        THEN RAISE EXCEPTION 'Owned startup fixture required'; END IF;
      INSERT INTO courses(title,slug,format,state)
        VALUES('Synthetic startup prerequisite','masa-banishima','document','draft') RETURNING id INTO fixture_id;
      previous_command := current_setting('waitlist.command',true);
      PERFORM set_config('waitlist.command','authorized',true);
      INSERT INTO course_waitlist_configurations(course_id,headline,short_description,confirmation_message,wording_version,cohort_label)
        VALUES(fixture_id,'Synthetic previous heading','Synthetic startup description','Synthetic confirmation','startup-proof-v1','Synthetic cohort');
      PERFORM set_config('waitlist.command',coalesce(previous_command,''),true);
    END $$;`)
  await originalUp(args)
}
