import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import type {Payload} from 'payload'
import type {MigrateUpArgs, MigrateDownArgs} from '@payloadcms/db-postgres'
import {drizzle} from 'drizzle-orm/node-postgres'
import {up as backupUp} from '../../migrations/20261228_160000_chronic_dehydration_release_backup'
import {up, down} from '../../migrations/20261229_200000_masa_catalog_card'
import {readCatalogEntries} from '../../site/catalog'
import {CatalogAction, courseDatePending} from '../../site/catalog-action'
import {masaCopy} from '../../waitlist/masa-copy'

/** Actual PostgreSQL + Payload projection, with the old deployed two-row layout. */
export async function verifyMasaCatalogMigration(payload: Payload, cardId: number) {
  const pool = payload.db.pool
  const connection = await pool.connect()
  const args = {db: drizzle(connection)} as unknown as MigrateUpArgs & MigrateDownArgs
  const snapshot = async () => ({
    courses: (await pool.query('SELECT * FROM courses ORDER BY id')).rows,
    registrations: (await pool.query('SELECT * FROM course_waitlist_entries ORDER BY id')).rows,
    enrollments: (await pool.query('SELECT * FROM enrollments ORDER BY id')).rows,
    policies: (await pool.query('SELECT * FROM course_registration_policies ORDER BY course_id')).rows,
  })
  const action = (entry: Awaited<ReturnType<typeof readCatalogEntries>>[number]) => renderToStaticMarkup(createElement(CatalogAction, {href:entry.href,label:entry.linkLabel,upcoming:entry.status==='upcoming',showPendingDate:entry.showPendingDate}))
  const before = await snapshot()
  const oldCard = before.courses.find(row => row.id === cardId)!
  const entryBefore = (await readCatalogEntries(payload)).find(entry => entry.href === '/courses/masa-banishima')!
  assert.ok(entryBefore, 'old live card exists separately from registration course')
  assert.equal(entryBefore.statusLabel, 'הרשמה לרשימת ההמתנה למחזור הבא')
  assert.equal(entryBefore.linkLabel, 'עדכנו אותי כשההרשמה נפתחת')
  assert.equal(entryBefore.status, 'upcoming', 'old editorial card is upcoming despite canonical free-registration policy')
  assert.ok(!before.policies.some(row => row.course_id === cardId), 'catalog-only row has no registration policy')
  try {
    await connection.query('BEGIN')
    await backupUp(args)
    await up(args)
    await connection.query('COMMIT')
    const once = await snapshot()
    const backup = (await pool.query("SELECT * FROM course_release_backups WHERE release_key='tasks114-masa-catalog-card-2026-12-29'")).rows
    await up(args)
    assert.deepEqual(await snapshot(), once, 'up is idempotent including timestamps')
    assert.deepEqual((await pool.query("SELECT * FROM course_release_backups WHERE release_key='tasks114-masa-catalog-card-2026-12-29'")).rows, backup, 'original backup retained')
    const approved = (await readCatalogEntries(payload)).find(entry => entry.href === '/courses/masa-banishima/waitlist')!
    assert.deepEqual({badge:approved.statusLabel,details:approved.formatLabel,description:approved.body,button:approved.linkLabel,href:approved.href,status:approved.status}, {
      badge:masaCopy.badge,details:masaCopy.details,description:masaCopy.description,button:masaCopy.cardCta,href:'/courses/masa-banishima/waitlist',status:'upcoming',
    })
    assert.ok(action(approved).includes('href="/courses/masa-banishima/waitlist"'))
    assert.ok(action(approved).includes(masaCopy.cardCta))
    assert.ok(!action(approved).includes(courseDatePending))
    const allowed = ['catalog_display','catalog_status_label','catalog_format_label','catalog_description','catalog_button_label','catalog_href']
    const changed = once.courses.find(row => row.id === cardId)!
    assert.deepEqual(Object.fromEntries(Object.entries(changed).filter(([key]) => !allowed.includes(key))), Object.fromEntries(Object.entries(oldCard).filter(([key]) => !allowed.includes(key))))
    assert.deepEqual({...once,courses:once.courses.filter(row=>row.id!==cardId)}, {...before,courses:before.courses.filter(row=>row.id!==cardId)}, 'all other courses, registrations, policies and enrollments unchanged')
    await down(args)
    assert.deepEqual(await snapshot(),before,'down restores every previous value, including original labels/href/display')
    await down(args)
    assert.deepEqual(await snapshot(),before,'repeated down does nothing')
    await up(args)
    await pool.query('UPDATE courses SET catalog_button_label=$1 WHERE id=$2',['Later editorial change',cardId])
    await down(args)
    assert.equal((await pool.query('SELECT catalog_button_label FROM courses WHERE id=$1',[cardId])).rows[0].catalog_button_label,'Later editorial change','down never overwrites later edits')
    await up(args) // Leave the OLD-data fixture migrated for the real /courses visual gate.
    assert.deepEqual(await snapshot(),once)
    console.log('PASS old live two-row catalog: actual migration up twice/down/up; exact Payload projection + rendered CTA; rollback edit guard; unrelated data unchanged')
  } catch (error) {
    await connection.query('ROLLBACK')
    throw error
  } finally {connection.release()}
}
