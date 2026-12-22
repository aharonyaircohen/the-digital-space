import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import {readConversionSQL} from '../conversion/sql-source.mjs'

const connectionString=process.env.CONVERSION_PROOF_DATABASE_URL
// Opt-in only: never connect to the application's ambient database.
test('additive conversion migration repairs Payload lock metadata and is repeatable', {skip:!connectionString},async()=>{
 const url=new URL(connectionString)
 assert.equal(url.hostname,'127.0.0.1')
 assert.equal(url.port,'55479')
 assert.equal(url.pathname,'/conversion_proof')
 const pool=new pg.Pool({connectionString})
 const db=await pool.connect()
 const tables=['registration_offerings','waitlist_invitations','conversion_dispatches','conversion_journal']
 try {
  await db.query('BEGIN')
  // Shadow only the lock table so existing columns without FKs/indexes are also
  // exercised, without removing anything from the migrated proof database.
  await db.query('CREATE SCHEMA conversion_lock_migration_proof')
  await db.query('SET LOCAL search_path=conversion_lock_migration_proof,public')
  await db.query(`CREATE TABLE payload_locked_documents_rels (
   id serial PRIMARY KEY, registration_offerings_id integer,
   waitlist_invitations_id integer, marker text
  )`)
  await db.query("INSERT INTO payload_locked_documents_rels(marker) VALUES ('preserved')")
  const source=await readConversionSQL()
  for(let run=0;run<2;run++) {
   await db.query(source)
   for(const table of tables) {
    const column=table+'_id'
    const columns=await db.query(`SELECT attname,format_type(atttypid,atttypmod) type FROM pg_attribute
     WHERE attrelid='payload_locked_documents_rels'::regclass AND attname=$1`,[column])
    assert.deepEqual(columns.rows,[{attname:column,type:'integer'}])
    const fk=await db.query(`SELECT confrelid::regclass::text target,confdeltype,confupdtype,
     pg_get_constraintdef(oid) definition FROM pg_constraint
     WHERE conrelid='payload_locked_documents_rels'::regclass AND conname=$1`,['payload_locked_documents_rels_'+table+'_fk'])
    assert.equal(fk.rows.length,1)
    assert.equal(fk.rows[0].target,table)
    assert.equal(fk.rows[0].confdeltype,'c')
    assert.equal(fk.rows[0].confupdtype,'a')
    assert.ok(fk.rows[0].definition.startsWith(`FOREIGN KEY (${column})`))
    const indexes=await db.query(`SELECT pg_get_indexdef(indexrelid) definition FROM pg_index
     WHERE indrelid='payload_locked_documents_rels'::regclass`)
    assert.ok(indexes.rows.some(({definition})=>definition.includes('payload_locked_documents_rels_'+table+'_id_idx')&&definition.includes(`USING btree (${column})`)))
   }
   assert.deepEqual((await db.query('SELECT marker FROM payload_locked_documents_rels')).rows,[{marker:'preserved'}])
  }
  // Preferences reference the authenticating user, not every content collection.
  const preferences=await db.query(`SELECT column_name FROM information_schema.columns
   WHERE table_schema='public' AND table_name='payload_preferences_rels' AND column_name LIKE '%_id'
   ORDER BY column_name`)
  assert.deepEqual(preferences.rows.map(row=>row.column_name),['parent_id','users_id'])
 } finally {
  await db.query('ROLLBACK')
  db.release()
  await pool.end()
 }
})
