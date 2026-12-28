import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {saveConfiguration, setMode, publicCourse, submit, command} from '../waitlist/postgres.ts'
import {parseCourseSubmission} from '../waitlist/course-profile.ts'
import {handleSubmit} from '../waitlist/service.ts'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'
const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.port, '55476'); assert.equal(url.pathname, '/t76_free')
assert.equal(process.env.APP_ENV, 'local'); assert.equal(process.env.EMAIL_SENDING_ENABLED, 'false')
Object.assign(process.env, {WAITLIST_ENABLED: 'true', WAITLIST_ORIGIN: 'http://127.0.0.1:8876', WAITLIST_RATE_SECRET: 't'.repeat(32), WAITLIST_EXCLUDED_EMAILS: 'excluded@example.invalid'})
const payload = await getPayload({config}), pool = payload.db.pool
try {
  assert.match((await pool.query('SHOW server_version')).rows[0].server_version, /^16\./)
  // Avoid protected numeric ids even in this owned disposable database.
  await pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),greatest((SELECT coalesce(max(id),0) FROM courses),100)); SELECT setval(pg_get_serial_sequence('users','id'),greatest((SELECT coalesce(max(id),0) FROM users),100))")
  const existingAdmin = (await payload.find({collection: 'users', where: {email: {equals: 'admin-t76@example.invalid'}}, limit: 1})).docs[0]
  const admin = existingAdmin ?? await payload.create({collection: 'users', data: {name: 'Owned Admin', email: 'admin-t76@example.invalid', password: 'owned-fixture-password-24', role: 'admin', disabled: false, testUser: true}})
  const existingWater = (await payload.find({collection: 'courses', where: {slug: {equals: 'mayim-marvim'}}, limit: 1})).docs[0]
  const water = existingWater ?? await payload.create({collection: 'courses', data: {title: copy['waitlist.courseTitle'], slug: 'mayim-marvim', format: 'document', state: 'draft', landing: {enabled: true, published: true}, catalog: {display: 'hidden'}, commerce: {registrationMode: 'closed'}}})
  const existingOther = (await payload.find({collection: 'courses', where: {slug: {equals: 't76-other-offering'}}, limit: 1})).docs[0]
  const other = existingOther ?? await payload.create({collection: 'courses', data: {title: 'Owned other offering', slug: 't76-other-offering', format: 'document', state: 'draft', landing: {enabled: true, published: true}}})
  const configuration = {headline: copy['waitlist.headline'], shortDescription: copy['waitlist.description'], estimatedPriceLabel: copy['waitlist.price'], confirmationMessage: copy['waitlist.confirmation'], wordingVersion: 'tasks76-draft-2026-12-28', expectedRevision: 0}
  for (const course of [water, other]) {
    if (!(await pool.query('SELECT id FROM course_waitlist_configurations WHERE course_id=$1', [course.id])).rows.length) await saveConfiguration(pool, course.id, admin.id, configuration)
    if (!(await pool.query('SELECT id FROM course_registration_policies WHERE course_id=$1', [course.id])).rows.length) await setMode(pool, course.id, admin.id, {mode: 'waitlist', expectedRevision: 0})
  }
  const origin = 'https://course-hub-private-preview.onrender.com'
  Object.assign(process.env, {APP_ENV: 'staging', SERVER_URL: origin, WAITLIST_ORIGIN: origin, WAITLIST_ENABLED: 'true', WAITLIST_RATE_SECRET: 't'.repeat(32), WAITLIST_EXCLUDED_EMAILS: 'excluded@example.invalid'})
  delete process.env.NEXT_PUBLIC_SERVER_URL
  const counts = async () => (await pool.query(`SELECT (SELECT count(*)::int FROM email_sends) emails, (SELECT count(*)::int FROM domain_events) jobs, (SELECT count(*)::int FROM enrollments) enrollments`)).rows[0]
  const before = await counts()
  const input = parseCourseSubmission(water.slug!, {fullName: 'QA Learner', email: 'water@example.invalid'})
  await Promise.all(Array.from({length: 8}, () => submit(pool, water.slug!, input)))
  assert.equal((await pool.query('SELECT count(*)::int n FROM course_waitlist_entries WHERE course_id=$1', [water.id])).rows[0].n, 1)
  await assert.rejects(submit(pool, water.slug!, {...input, email: null, phone: '+12025550123'}), /invalid_input/)
  await submit(pool, other.slug!, parseCourseSubmission(other.slug!, {fullName: 'QA Other', phone: '+12025550124'}))
  assert.equal((await publicCourse(pool, water.slug!))?.mode, 'waitlist')
  const post = (body: string, accept = 'application/json') => handleSubmit(new Request(origin + '/courses/mayim-marvim/waitlist/submit', {method: 'POST', headers: {origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded', accept, 'x-forwarded-for': '192.0.2.76'}, body}), pool, water.slug!)
  Object.assign(process.env, {RENDER: 'true', WAITLIST_TRUST_RENDER_PROXY: 'true'})
  assert.equal((await post('fullName=QA&phone=0501234567&honeypot=trap')).status, 422)
  assert.equal((await post('fullName=QA&email=qa%40example.invalid&email=duplicate%40example.invalid')).status, 422)
  const success = await post('fullName=QA&email=post%40example.invalid', 'text/html')
  assert.equal(success.status, 200); assert.ok((await success.text()).includes(copy['waitlist.confirmation']))
  assert.equal(success.headers.get('location'), null)
  // Suppressed contacts remain suppressed after retries.
  await command(pool, db => db.query("UPDATE course_waitlist_entries SET status='unsubscribed', revision=revision+1, status_changed_at=now() WHERE course_id=$1 AND email_normalized=$2", [water.id, input.email]))
  await submit(pool, water.slug!, input)
  assert.equal((await pool.query('SELECT status FROM course_waitlist_entries WHERE course_id=$1 AND email_normalized=$2', [water.id, input.email])).rows[0].status, 'unsubscribed')
  assert.deepEqual(await counts(), before)
  Object.assign(process.env, {APP_ENV: 'production', SERVER_URL: 'https://gameofcreation.tech', WAITLIST_ORIGIN: 'https://gameofcreation.tech'})
  assert.equal(await publicCourse(pool, water.slug!), null)
  await assert.rejects(submit(pool, water.slug!, input), /course_unavailable/)
  assert.ok(await publicCourse(pool, other.slug!))
  console.log('PASS PostgreSQL 16: concurrent dedup, required email/no phone, repeated fields, validation before honeypot, POST-only confirmation, suppressed retry, unrelated phone waitlist, production isolation, zero email/job/enrollment deltas')
} finally {await payload.destroy()}
