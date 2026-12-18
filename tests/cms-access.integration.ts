import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
const url = new URL(process.env.DATABASE_URL || '')
if (url.hostname !== '127.0.0.1' || url.port !== '55472' || url.pathname !== '/cms_phase1' ||
  (!process.env.TMPDIR?.includes('/kod-cms-p1-work/') && !process.env.TMPDIR?.includes('/cms-phase1-proof/'))) throw new Error('Owned disposable access database only')
const payload = await getPayload({config})
let count = 0
const stamp = Date.now()
try {
  const admin = await payload.create({collection: 'users', data: {email: `access-admin-${stamp}@example.test`, password: 'fixture-password', role: 'admin', name: 'Fixture', testUser: true, disabled: false}})
  const user = {...admin, collection: 'users' as const}
  const pdf = Buffer.from(await (await import('./fixture-pdf.mjs')).minimalPDF().arrayBuffer())
  for (const preview of [false, true]) {
    const learner = await payload.create({collection: 'users', user, data: {email: `access-${preview}-${stamp}@example.test`, name: 'Fixture', role: 'learner', testUser: true, disabled: false, canPreviewDrafts: preview}})
    const course = await payload.create({collection: 'courses', user, data: {title: 'Fixture', slug: `access-${preview}-${stamp}`, format: 'document', state: 'draft'}})
    const attachment = await payload.create({collection: 'media', user, data: {course: course.id}, file: {name: 'retained-access.pdf', data: pdf, size: pdf.length, mimetype: 'application/pdf'}})
    const body = {root: {type: 'root', version: 1, children: [{type: 'paragraph', version: 1, children: [{type: 'text', version: 1, text: 'Fixture'}]}], direction: null, format: '' as const, indent: 0}}
    const lesson = await payload.create({collection: 'lessons', user, data: {course: course.id, title: 'Fixture', position: 100, body, attachment: attachment.id, state: 'published'}})
    if (!preview) await payload.update({collection: 'courses', id: course.id, user, data: {state: 'published'}})
    if (preview) await payload.update({collection: 'lessons', id: lesson.id, user, data: {state: 'draft'}})
    await payload.create({collection: 'enrollments', user, data: {user: learner.id, course: course.id}})
    await payload.db.pool.query("INSERT INTO lesson_progress(user_id,lesson_id,status,last_position_seconds) VALUES($1,$2,'in_progress',37)", [learner.id, lesson.id])
    const progress = async () => (await payload.db.pool.query('SELECT to_jsonb(p)::text AS snapshot FROM lesson_progress p WHERE user_id=$1 AND lesson_id=$2', [learner.id, lesson.id])).rows[0].snapshot
    const originalProgress = await progress()
    for (const archivedAt of [new Date().toISOString(), null]) {
      await payload.update({collection: 'courses', id: course.id, user, data: {archivedAt}})
      for (const [collection, id] of [['courses', course.id], ['lessons', lesson.id], ['media', attachment.id]] as const) {
        assert.ok(await payload.findByID({collection, id, user: learner, overrideAccess: false}))
        await assert.rejects(payload.findByID({collection, id, user: {...learner, disabled: true}, overrideAccess: false}))
      }
      assert.equal(await progress(), originalProgress)
    }
    count++; console.log(`PASS ${preview ? 'authorized draft preview' : 'ordinary published enrollment'} course/lesson/attachment access and exact progress through archive/restore; disabled learner denied`)
    if (preview) {
      await payload.update({collection: 'users', id: learner.id, user, data: {canPreviewDrafts: false}})
      await assert.rejects(payload.findByID({collection: 'courses', id: course.id, user: learner, overrideAccess: false}))
      count++; console.log('PASS preview capability is resolved from current database state')
    }
  }
  console.log(`Access integration: ${count}/${count}`)
} finally {await payload.destroy()}
