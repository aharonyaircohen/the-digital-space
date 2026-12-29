import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Pool} from 'pg'
import {drizzle} from 'drizzle-orm/node-postgres'
import {up,down} from '../migrations/20261229_210000_masa_waitlist_no_headline.ts'
import type {MigrateUpArgs,MigrateDownArgs} from '@payloadcms/db-postgres'

const url=new URL(process.env.DATABASE_URL || '')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55494');assert.equal(url.pathname,'/task114')
const pool=new Pool({connectionString:url.href})
const client=await pool.connect()
const db=drizzle(client)
const oldSQL=readFileSync(new URL('./fixtures/waitlist-no-headline-baseline/schema.sql.txt',import.meta.url),'utf8')
const backupSQL=readFileSync('deployment/chronic-dehydration-76-backup.sql','utf8')
const key='tasks114-masa-waitlist-headline-2026-12-29'
async function setup(name:string,kind:'present'|'missing'|'duplicate') {
  await client.query(`CREATE SCHEMA ${name}; SET search_path=${name},public;
    CREATE TABLE courses(id integer PRIMARY KEY,title text,slug text,commerce_registration_mode text,interest_form_open boolean);
    CREATE TABLE users(id integer PRIMARY KEY); CREATE TABLE enrollments(id integer PRIMARY KEY);`)
  await client.query(oldSQL);await client.query(backupSQL)
  await client.query("SELECT set_config('waitlist.command','authorized',false)")
  await client.query(`INSERT INTO courses(id,title,slug) VALUES(114,'מסע בנשימה',$1),(115,'Water','mayim-marvim'),(116,'Other','other-course')`,[kind==='missing'?'missing-masa':'masa-banishima'])
  await client.query(`INSERT INTO course_waitlist_configurations(course_id,headline,short_description,confirmation_message,wording_version,cohort_label)
    SELECT id,'הרשמה לרשימת ההמתנה למחזור הבא','Existing approved description','Existing confirmation','old-v1','המחזור הבא' FROM courses`)
  await client.query(`INSERT INTO course_waitlist_entries(course_id,full_name,phone_normalized,first_source,requested_at,status_changed_at,request_wording_version)
    VALUES(114,'Legacy phone-only','+12025550114','direct',now(),now(),'old-v1')`)
  if(kind==='duplicate'){
    await client.query("INSERT INTO courses(id,title,slug) VALUES(117,'Duplicate','masa-banishima')")
    await client.query("INSERT INTO course_waitlist_configurations(course_id,headline,short_description,confirmation_message,wording_version) VALUES(117,'Old heading','Description','Confirmation','v1')")
  }
  await client.query("SELECT set_config('waitlist.command','',false)")
}
const rows=async(table:string)=>(await client.query(`SELECT * FROM ${table} ORDER BY id`)).rows
const constraint=async()=>(await client.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='course_waitlist_configurations'::regclass AND conname='waitlist_config_copy'")).rows[0].definition
try {
  for(const kind of ['missing','duplicate'] as const){
    await setup('no_headline_'+kind,kind)
    const before=await rows('course_waitlist_configurations'),oldConstraint=await constraint(),contacts=await rows('course_waitlist_entries')
    await assert.rejects(up({db} as unknown as MigrateUpArgs))
    assert.deepEqual(await rows('course_waitlist_configurations'),before)
    assert.deepEqual(await rows('course_waitlist_entries'),contacts)
    assert.equal(await constraint(),oldConstraint)
    assert.equal((await client.query('SELECT count(*)::int n FROM course_release_backups')).rows[0].n,0)
  }
  await setup('no_headline_present','present')
  assert.match(await constraint(),/headline\)\) >= 1/)
  const before=await rows('course_waitlist_configurations'),contacts=await rows('course_waitlist_entries'),courses=await rows('courses')
  await up({db} as unknown as MigrateUpArgs)
  const after=await rows('course_waitlist_configurations')
  assert.equal(after[0].headline,'');assert.equal(after[0].cohort_label,null)
  assert.equal(Number(after[0].revision),Number(before[0].revision)+1)
  assert.deepEqual(after.slice(1),before.slice(1));assert.deepEqual(await rows('courses'),courses)
  assert.deepEqual(await rows('course_waitlist_entries'),contacts)
  const backup=(await client.query('SELECT * FROM course_release_backups WHERE release_key=$1',[key])).rows[0]
  assert.equal(backup.course_snapshot.id,114);assert.equal(backup.course_snapshot.slug,'masa-banishima')
  assert.equal(backup.course_snapshot.headline,before[0].headline);assert.equal(backup.course_snapshot.cohort_label,before[0].cohort_label)
  await up({db} as unknown as MigrateUpArgs)
  assert.deepEqual(await rows('course_waitlist_configurations'),after)
  assert.deepEqual((await client.query('SELECT * FROM course_release_backups WHERE release_key=$1',[key])).rows[0],backup)
  await down({db} as unknown as MigrateDownArgs)
  assert.deepEqual(await rows('course_waitlist_configurations'),after)
  assert.match(await constraint(),/headline\)\) >= 0/)
  await assert.rejects(client.query("UPDATE course_waitlist_configurations SET headline='unauthorized' WHERE course_id=114"),/Waitlist command required/)
  await client.query('BEGIN')
  await client.query("SELECT set_config('waitlist.command','authorized',true)")
  for(const headline of ['', ' ', 'x'.repeat(140)])await client.query('UPDATE course_waitlist_configurations SET headline=$1 WHERE course_id=114',[headline])
  await assert.rejects(client.query('UPDATE course_waitlist_configurations SET headline=$1 WHERE course_id=114',['x'.repeat(141)]),/waitlist_config_copy/)
  await client.query('ROLLBACK')
  assert.deepEqual(await rows('course_waitlist_entries'),contacts)
  console.log('PASS actual old-schema PostgreSQL: missing/duplicate fail closed before DDL/backup; exact Masa only; immutable backup rerun; stable revision; contact/course preservation; trigger restored; bounds; forward-only down')
} finally {client.release();await pool.end()}
