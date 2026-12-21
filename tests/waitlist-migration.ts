import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import type {MigrateUpArgs,MigrateDownArgs} from '@payloadcms/db-postgres'
import {getPayload} from 'payload'
import config from '../payload.config'
import {migrations} from '../migrations'
import {readWaitlistSQL} from '../waitlist/sql-source.mjs'
const connection=new URL(process.env.DATABASE_URL||'')
assert.equal(connection.hostname,'127.0.0.1');assert.equal(connection.port,'55439');assert.equal(connection.pathname,'/waitlist_upgrade')
process.env.PAYLOAD_MIGRATING='true'
const payload=await getPayload({config,disableOnInit:true})
const portable=migrations.map(m=>({...m,up:(args:unknown)=>m.up(args as MigrateUpArgs),down:(args:unknown)=>m.down(args as MigrateDownArgs)}))
try {
 await payload.db.migrate({migrations:portable.slice(0,-1)})
 const db=payload.db.pool
 assert.equal((await db.query("SELECT to_regclass('course_waitlist_entries') AS t")).rows[0].t,null)
 await db.query("INSERT INTO courses(id,title,slug,format,state,interest_form_open) VALUES(41001,'Synthetic legacy upgrade','issue31-upgrade-legacy','document','draft',true)")
 const before=(await db.query('SELECT * FROM courses WHERE id=41001')).rows[0]
 await payload.db.migrate({migrations:portable.slice(-1)})
 assert.deepEqual((await db.query('SELECT * FROM courses WHERE id=41001')).rows[0],before)
 const sql=await readWaitlistSQL();await db.query(sql);await db.query(sql)
 assert.equal(Number((await db.query('SELECT count(*) n FROM course_registration_policies')).rows[0].n),0)
 assert.equal(Number((await db.query('SELECT count(*) n FROM course_waitlist_entries')).rows[0].n),0)
 const constraints=(await db.query("SELECT conname FROM pg_constraint WHERE conname LIKE 'waitlist_%' ORDER BY conname")).rows.map(r=>r.conname)
 assert.ok(constraints.includes('waitlist_entry_cohort_course'));assert.ok(constraints.includes('waitlist_event_reason'));assert.ok(constraints.includes('waitlist_audit_actor'))
 await writeFile((process.env.WAITLIST_PROOF_EVIDENCE||'../evidence')+'/migration-proof.json',JSON.stringify({migrations:migrations.length,legacyCourseUnchanged:true,noImplicitOptIn:true,repeatedSQL:true,constraints},null,2))
 console.log('PASS waitlist additive upgrade: legacy row byte-equivalent, no opt-in/import, repeated SQL, constraints')
} finally {await payload.destroy()}
