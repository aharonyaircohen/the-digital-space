// Loopback-only disposable browser fixture; never run against staging.
import {getPayload} from 'payload'
import {writeFileSync} from 'node:fs'
import config from '../payload.config'
import {seedSite} from '../site/seed'
if (process.env.APP_ENV !== 'local' || new URL(process.env.DATABASE_URL || '').hostname !== '127.0.0.1' || process.env.SHELL_FIXTURE !== 'owned-empty-db') throw Error('Disposable loopback fixture required')
const payload = await getPayload({config})
try {
  if ((await payload.count({collection: 'users'})).totalDocs !== 0) throw Error('Empty fixture required')
  await seedSite(payload, true)
  const email = 'shell-learner@example.invalid'
  const password = process.env.PROOF_ADMIN_PASSWORD!
  await payload.create({collection: 'users', data: {email: 'shell-admin@example.invalid', password, role: 'admin', disabled: false, testUser: true}})
  const learner = await payload.create({collection: 'users', data: {email, password, name: 'Shell fixture', role: 'learner', disabled: false, testUser: true}})
  const course = await payload.create({collection: 'courses', data: {title: 'Shell course fixture', state: 'draft', format: 'document'}})
  if (course.id === 4) throw Error('Forbidden course id in fixture')
  await payload.create({collection: 'enrollments', data: {course: course.id, user: learner.id}})
  for (const position of [1, 2]) await payload.create({collection: 'lessons', data: {course: course.id, title: 'Shell lesson fixture ' + position, position, state: 'published', body: {root: {type: 'root', version: 1, direction: 'rtl', format: '', indent: 0, children: [{type: 'paragraph', version: 1, direction: 'rtl', format: '', indent: 0, children: [{type: 'text', version: 1, text: 'Shell lesson body', format: 0, detail: 0, mode: 'normal', style: ''}]}]}}}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  const session = await payload.login({collection: 'users', data: {email, password}})
  writeFileSync(process.env.SHELL_FIXTURE_TOKEN!, session.token!, {mode: 0o600})
} finally {await payload.destroy()}
