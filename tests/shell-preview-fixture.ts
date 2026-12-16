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
  await payload.create({collection: 'users', data: {email, password, name: 'Shell fixture', role: 'learner', disabled: false, testUser: true}})
  const session = await payload.login({collection: 'users', data: {email, password}})
  writeFileSync(process.env.SHELL_FIXTURE_TOKEN!, session.token!, {mode: 0o600})
} finally {await payload.destroy()}
