import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {getPayload} from 'payload'
import config from '../payload.config'
import type {Lesson} from '../payload-types'
import {loadPlan} from '../staging/chronic-dehydration-full-import.mjs'
const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.port, '55476'); assert.equal(url.pathname, '/t76_free')
assert.equal(process.env.APP_ENV, 'local'); assert.equal(process.env.EMAIL_SENDING_ENABLED, 'false')
const payload = await getPayload({config})
try {
  await payload.db.pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),greatest((SELECT coalesce(max(id),0) FROM courses),100)); SELECT setval(pg_get_serial_sequence('users','id'),greatest((SELECT coalesce(max(id),0) FROM users),100))")
  const plan = loadPlan()
  let course = (await payload.find({collection: 'courses', where: {slug: {equals: 'chronic-dehydration-1'}}, limit: 1})).docs[0]
  if (!course) {
    course = await payload.create({collection: 'courses', data: {...plan.course, format: 'video'}})
    for (const unit of plan.units) await payload.create({collection: 'lessons', data: {course: course.id, title: unit.title, position: unit.position, body: unit.body as Lesson['body'], youtubeUrl: unit.youtubeUrl, state: 'published'}})
    course = await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  }
  const learner = await payload.create({collection: 'users', data: {email: 'ui-t76@example.invalid', password: 'owned-fixture-password-24', name: 'QA Learner', role: 'learner', disabled: false, testUser: true}})
  await payload.create({collection: 'enrollments', data: {user: learner.id, course: course.id}})
  const login = await payload.login({collection: 'users', data: {email: learner.email, password: 'owned-fixture-password-24'}})
  const lessons = (await payload.find({collection: 'lessons', where: {course: {equals: course.id}}, sort: 'position', pagination: false})).docs
  writeFileSync('/srv/codex/projects/kod-t76-build2-work/tmp/ui-fixture.json', JSON.stringify({courseID: course.id, lastLessonID: lessons.at(-1)!.id, token: login.token}), {mode: 0o600})
  console.log('PASS owned ten-lesson UI fixture')
} finally {await payload.destroy()}
