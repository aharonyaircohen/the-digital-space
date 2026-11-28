// Run after migrations against a dedicated throwaway, empty PostgreSQL database.
import assert from 'node:assert/strict'
import { getPayload, ValidationError } from 'payload'
import config from '../payload.config'

const payload = await getPayload({config})
try {
  assert.equal((await payload.count({collection: 'courses'})).totalDocs, 0, 'Use a fresh test database')
  const doc = await payload.create({collection: 'courses', data: {title: 'Document', state: 'draft', format: 'document'}})
  const video = await payload.create({collection: 'courses', data: {title: 'Video', state: 'draft', format: 'video'}})
  await payload.create({collection: 'users', data: {
    email: 'fixture-admin@example.invalid', role: 'admin', password: 'local-throwaway-test-password',
  }})
  const learner = await payload.create({collection: 'users', data: {
    email: 'fixture@example.invalid', name: 'Proof learner', role: 'learner', password: 'local-throwaway-test-password',
  }})
  const otherLearner = await payload.create({collection: 'users', data: {
    email: 'fixture-other@example.invalid', name: 'Proof learner', role: 'learner', password: 'local-throwaway-test-password',
  }})
  await payload.create({collection: 'enrollments', data: {course: video.id, user: learner.id}})
  const create = (course: number, title: string, position: number, youtubeUrl?: string) => payload.create({
    collection: 'lessons', data: {course, title, position, ...(youtubeUrl ? {youtubeUrl} : {})},
  })
  const url = 'https://www.youtube.com/watch?v=M7lc1UVf-VE'
  await assert.rejects(create(video.id, 'Missing video', 10), ValidationError)
  await assert.rejects(create(video.id, 'Invalid video', 10, 'https://example.invalid'), ValidationError)
  await assert.rejects(create(doc.id, 'Missing document body', 10), ValidationError)
  const documentLesson = await payload.create({collection: 'lessons', data: {
    course: doc.id, title: 'Document body', position: 10,
    body: {root: {type: 'root', direction: null, format: '', indent: 0, version: 1, children: [
      {type: 'paragraph', version: 1, children: [{type: 'text', version: 1, text: 'Retained text'}]},
    ]}},
  }})
  assert.equal(documentLesson.body?.root.children[0]?.type, 'paragraph')
  assert.equal(documentLesson.youtubeUrl, null)
  const middle = await create(video.id, 'Middle', 20, url)
  await create(video.id, 'Last', 30, url)
  await create(video.id, 'First', 10, url)
  assert.equal(middle.body, null)
  await assert.rejects(payload.update({collection: 'lessons', id: middle.id, data: {youtubeUrl: null}}), ValidationError)
  await payload.update({collection: 'lessons', id: middle.id, data: {position: 5}})
  await payload.update({collection: 'courses', id: doc.id, data: {state: 'published'}})
  await payload.update({collection: 'courses', id: video.id, data: {state: 'published'}})
  const view = (user?: typeof learner) => payload.find({
    collection: 'lessons', overrideAccess: false, user, depth: 0, pagination: false,
    where: {course: {equals: video.id}}, select: {title: true, youtubeUrl: true},
  })
  assert.deepEqual((await view(learner)).docs.map(({title}) => title), ['Middle', 'First', 'Last'])
  assert.ok((await view(learner)).docs.every(({youtubeUrl}) => youtubeUrl === url))
  await assert.rejects(view(otherLearner), {name: 'Forbidden'})
  await assert.rejects(view(), {name: 'Forbidden'})
  console.log('PASS real PostgreSQL and Payload: validation, video-only create, reorder and enrollment authorization')
} finally {
  await payload.destroy()
}
