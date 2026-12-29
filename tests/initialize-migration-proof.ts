import assert from 'node:assert/strict'
import pg from 'pg'
import {getPayload} from 'payload'
import type {MigrateUpArgs, MigrateDownArgs} from '@payloadcms/db-postgres'
import {assertMigrationProofEnvironment, migrationProofBoundary} from './helpers/migration-proof.mjs'

// Only the caller's newly created, empty proof databases may receive fixtures.
// Check before Payload initializes anything; never adopt an existing schema/ledger.
const connection = assertMigrationProofEnvironment(process.env)
const owner = new pg.Client({connectionString:connection.href})
try {
  await owner.connect()
  const {rows:[database]} = await owner.query(`SELECT pg_get_userbyid(datdba)=current_user AS owned
    FROM pg_database WHERE datname=current_database()`)
  assert.equal(database.owned, true, 'Proof database must belong to this connection owner')
  const {rows:[objects]} = await owner.query(`SELECT count(*)::int AS n FROM pg_namespace
    WHERE nspname NOT IN ('public','information_schema') AND nspname !~ '^pg_'`)
  assert.equal(objects.n, 0, 'Proof database must have no application schemas')
  const {rows:[relations]} = await owner.query(`SELECT count(*)::int AS n FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'`)
  assert.equal(relations.n, 0, 'Proof database must be fresh and empty')
  const {rows:[routines]} = await owner.query(`SELECT count(*)::int AS n FROM pg_proc p
    JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'`)
  assert.equal(routines.n, 0, 'Proof database must have no application routines')
} finally {await owner.end()}

const {default:config} = await import('../payload.config')
const {migrations} = await import('../migrations')
const boundary = migrationProofBoundary(migrations)
const portable = migrations.map(m => ({...m,
  up:(args:unknown) => m.up(args as MigrateUpArgs),
  down:(args:unknown) => m.down(args as MigrateDownArgs),
}))
const payload = await getPayload({config, disableOnInit:true})
try {
  await payload.db.migrate({migrations:portable.slice(0, boundary)})
  const db = payload.db.pool
  // Insert only: no upsert, real rows, policy opt-in, contacts or published course.
  let fixtureID: number
  const fixture = await db.connect()
  try {
    await fixture.query('BEGIN')
    const {rows:[course]} = await fixture.query(`INSERT INTO courses(title,slug,format,state)
      VALUES('Synthetic migration prerequisite','masa-banishima','document','draft') RETURNING id`)
    fixtureID = course.id
    await fixture.query("SELECT set_config('waitlist.command','authorized',true)")
    await fixture.query(`INSERT INTO course_waitlist_configurations
      (course_id,headline,short_description,confirmation_message,wording_version,cohort_label)
      VALUES($1,'Synthetic previous heading','Synthetic proof description','Synthetic confirmation','proof-v1','Synthetic cohort')`, [course.id])
    await fixture.query('COMMIT')
  } catch(error) {await fixture.query('ROLLBACK');throw error}
  finally {fixture.release()}
  await payload.db.migrate({migrations:portable.slice(boundary)})
  const ledger = async () => (await db.query('SELECT * FROM payload_migrations ORDER BY id')).rows
  const before = await ledger()
  assert.deepEqual(before.map(row => row.name).sort(), migrations.map(m => m.name).sort())
  const configuration = async () => (await db.query('SELECT * FROM course_waitlist_configurations')).rows
  const migrated = await configuration()
  assert.equal(migrated.length, 1)
  assert.equal(migrated[0].headline, '')
  assert.equal(migrated[0].cohort_label, null)
  const backup = async () => (await db.query('SELECT * FROM course_release_backups ORDER BY release_key')).rows
  const saved = await backup()
  assert.equal(saved.find(row => row.release_key === 'tasks114-masa-waitlist-headline-2026-12-29')?.course_snapshot.headline, 'Synthetic previous heading')
  await payload.db.migrate({migrations:portable})
  assert.deepEqual(await ledger(), before)
  assert.deepEqual(await configuration(), migrated)
  assert.deepEqual(await backup(), saved)
  // Existing auth/consent proofs own the Masa slug for their separate fixtures.
  // Retain this draft and its configuration/backup, but release that test authority.
  const renamed = await db.query(`UPDATE courses SET slug='synthetic-migration-prerequisite'
    WHERE id=$1 AND slug='masa-banishima' AND state='draft' RETURNING id`, [fixtureID])
  assert.equal(renamed.rowCount, 1)
  console.log(`PASS fresh proof initialization: all ${migrations.length} migrations ledgered; strict release applied; full-chain rerun unchanged.`)
} finally {await payload.destroy()}
