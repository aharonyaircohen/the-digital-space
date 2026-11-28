import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { store } from '../auth/google-store'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
try {
  const course = await payload.create({collection: 'courses', data: {title: 'Student management proof', slug: 'proof-course', state: 'draft', format: 'document'}})
  const input = {email: '  STUDENT-PROOF@example.invalid ', name: 'נועה בדיקה', source: 'csv_import' as const,
    courseIds: [course.id, course.id], marketingConsent: true, externalIds: {smooveId: 'proof-smoove'}}
  const concurrent = await Promise.all([enrollStudent(payload.db.pool, input), enrollStudent(payload.db.pool, input)])
  assert.equal(concurrent.filter(result => result.action === 'create').length, 1)
  const id = concurrent[0].studentId!
  const find = () => payload.findByID({collection: 'users', id})
  const student = await find()
  assert.equal(student.email, 'student-proof@example.invalid')
  assert.equal(student.name, input.name)
  assert.equal(student.externalIds?.smooveId, 'proof-smoove')
  assert.ok(student.marketingConsentAt)
  const membership = await payload.count({collection: 'enrollments', where: {user: {equals: id}}})
  assert.equal(membership.totalDocs, 1)
  await assert.rejects(enrollStudent(payload.db.pool, {...input, courseIds: [2147483647]}), /לא מוכרים/)
  assert.equal((await find()).marketingConsentAt, student.marketingConsentAt)
  await payload.update({collection: 'users', id, data: {marketingConsent: false}})
  assert.equal((await find()).marketingConsentAt, null)
  await payload.update({collection: 'users', id, data: {marketingConsent: true}})
  assert.ok((await find()).marketingConsentAt)
  await enrollStudent(payload.db.pool, {...input, marketingConsent: false})
  assert.equal((await find()).marketingConsentAt, null)

  const identity = {sub: 'student-proof-sub', email: student.email, email_verified: true}
  const login = await store(payload).signIn(identity, null)
  assert.ok('session' in login)
  const countSessions = async () => (await payload.db.pool.query('SELECT count(*)::int AS count FROM google_learner_sessions WHERE user_id=$1', [id])).rows[0].count
  assert.equal(await countSessions(), 1)
  await payload.update({collection: 'users', id, data: {disabled: true}})
  assert.equal(await countSessions(), 0)
  await payload.update({collection: 'users', id, data: {disabled: false}})
  assert.equal(await store(payload).userID(login.session), null)

  await assert.rejects(payload.forgotPassword({collection: 'users', data: {email: student.email}, disableEmail: true}), /Password recovery is unavailable/)
  assert.ok(await payload.forgotPassword({collection: 'users', data: {email: 'admin@proof.invalid'}, disableEmail: true}))
  await payload.db.pool.query("UPDATE users SET reset_password_token=$1, reset_password_expiration=now()+interval '1 hour' WHERE id=$2",
    ['pre-existing-learner-reset-token', id])
  await assert.rejects(payload.resetPassword({collection: 'users', overrideAccess: false, data: {token: 'pre-existing-learner-reset-token', password: 'new-proof-password'}}), /Password recovery is unavailable/)
  console.log('PASS PostgreSQL normalized concurrent enrollment, consent transitions, Google session deletion and admin-only recovery.')
} finally {
  await payload.destroy()
}
