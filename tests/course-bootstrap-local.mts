import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import { bootstrapSyntheticCourses, syntheticPdf } from '../staging/bootstrap-synthetic-courses'
import { demoVideoTitle } from '../staging/video-fixtures'

assert.equal(new URL(process.env.DATABASE_URL || '').hostname, '127.0.0.1')
assert.match(process.env.PAYLOAD_MEDIA_DIR || '', /^\/tmp\//)
const payload = await getPayload({config})
try {
  assert.equal((await payload.count({collection: 'users'})).totalDocs, 0)
  await payload.create({collection: 'users', data: {
    email: 'bootstrap-admin@example.invalid', password: 'synthetic-password-only-1', role: 'admin',
  }})
  const learner = await payload.create({collection: 'users', data: {
    email: 'bootstrap-learner@example.invalid', password: 'synthetic-password-only-2', name: 'Proof learner', role: 'learner',
  }})
  await bootstrapSyntheticCourses(payload, learner.id, process.env.PAYLOAD_MEDIA_DIR!)
  const courses = await payload.find({collection: 'courses', pagination: false, depth: 0})
  assert.equal(courses.totalDocs, 2)
  assert(courses.docs.every(course => course.state === 'published'))
  assert.equal((await payload.count({collection: 'lessons'})).totalDocs, 6)
  assert.equal((await payload.count({collection: 'enrollments'})).totalDocs, 2)
  const originalMedia = (await payload.find({collection: 'media', depth: 0})).docs[0]
  assert.match(originalMedia.filename!, /-course-hub-preview-synthetic\.pdf$/)
  const originalBytes = await readFile(path.join(process.env.PAYLOAD_MEDIA_DIR!, originalMedia.filename!))
  assert.deepEqual(originalBytes, syntheticPdf)
  const video = courses.docs.find(({title}) => title === demoVideoTitle)!
  await payload.update({collection: 'courses', id: video.id, data: {state: 'draft'}})
  await bootstrapSyntheticCourses(payload, learner.id, process.env.PAYLOAD_MEDIA_DIR!)
  assert.equal((await payload.findByID({collection: 'courses', id: video.id})).state, 'draft')
  assert.equal((await payload.count({collection: 'courses'})).totalDocs, 2)
  assert.equal((await payload.count({collection: 'lessons'})).totalDocs, 6)
  assert.equal((await payload.count({collection: 'enrollments'})).totalDocs, 2)
  const retainedMedia = await payload.find({collection: 'media', depth: 0})
  assert.equal(retainedMedia.totalDocs, 1)
  assert.equal(retainedMedia.docs[0].id, originalMedia.id)
  assert.equal(retainedMedia.docs[0].filename, originalMedia.filename)
  assert.deepEqual(await readFile(path.join(process.env.PAYLOAD_MEDIA_DIR!, originalMedia.filename!)), originalBytes)
  console.log('PASS synthetic bootstrap transaction, first publication, repeat does not republish prior draft')
} finally {
  await payload.destroy()
}
