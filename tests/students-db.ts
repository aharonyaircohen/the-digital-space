import assert from 'node:assert/strict'
import { getPayload, type PayloadRequest } from 'payload'
import config from '../payload.config'
import { store } from '../auth/google-store'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const stamp = Date.now().toString(36)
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

  await assert.rejects(payload.forgotPassword({collection: 'users', data: {email: student.email}, disableEmail: true}), /שחזור סיסמה אינו זמין/)
  assert.ok(await payload.forgotPassword({collection: 'users', data: {email: 'admin@proof.invalid'}, disableEmail: true}))
  await payload.db.pool.query("UPDATE users SET reset_password_token=$1, reset_password_expiration=now()+interval '1 hour' WHERE id=$2",
    ['pre-existing-learner-reset-token', id])
  await assert.rejects(payload.resetPassword({collection: 'users', overrideAccess: false, data: {token: 'pre-existing-learner-reset-token', password: 'new-proof-password'}}), /שחזור סיסמה אינו זמין/)

  // Test user exclusion from students list and export
  const testUserCourse = await payload.create({collection: 'courses', data: {title: 'Test user exclusion', slug: 'test-user-exclusion', state: 'draft', format: 'document'}})
  await enrollStudent(payload.db.pool, {email: `normal-${stamp}@example.invalid`, name: 'לומד רגיל', source: 'manual', courseIds: [testUserCourse.id], marketingConsent: false})
  const testLearner = await enrollStudent(payload.db.pool, {email: `test-${stamp}@example.invalid`, name: 'לומד בדיקה', source: 'manual', courseIds: [testUserCourse.id], marketingConsent: false})
  await payload.db.pool.query('UPDATE users SET test_user=true WHERE id=$1', [testLearner.studentId])

  const {studentEndpoints} = await import('../students/endpoints')
  const getHandler = studentEndpoints.find(e => e.method === 'get')!.handler
  const origin = payload.config.serverURL!

  // Test list view
  const listReq = {payload, user: {role: 'admin'}, url: origin + '/admin/api/students'} as unknown as PayloadRequest
  const listRes = await getHandler(listReq)
  const listJson = await listRes.json()
  const listEmails = listJson.rows.map((r: {email: string}) => r.email)
  assert.ok(listEmails.includes('normal-' + stamp + '@example.invalid'), 'Normal learner should appear in list')
  assert.ok(!listEmails.includes('test-' + stamp + '@example.invalid'), 'Test user should NOT appear in list')

  // Test export view (view=export)
  const exportReq = {payload, user: {role: 'admin'}, url: origin + '/admin/api/students?view=export'} as unknown as PayloadRequest
  const exportRes = await getHandler(exportReq)
  const csvText = await exportRes.text()
  assert.ok(csvText.includes('normal-' + stamp + '@example.invalid'), 'Normal learner should appear in export')
  assert.ok(!csvText.includes('test-' + stamp + '@example.invalid'), 'Test user should NOT appear in export')

  // Verify choices view still works (unchanged - admins can find/manage test accounts)
  const choicesReq = {payload, user: {role: 'admin'}, url: origin + '/admin/api/students?view=choices&q=' + encodeURIComponent('test-' + stamp)} as unknown as PayloadRequest
  const choicesRes = await getHandler(choicesReq)
  const choicesJson = await choicesRes.json()
  const choicesLabels = (choicesJson.choices || []).map((c: {label: string}) => c.label)
  // The test learner should be present in choices, labelled with name and email
  assert.ok(choicesLabels.some((label: string) => label.includes('לומד בדיקה') && label.includes('test-' + stamp + '@example.invalid')),
    'Test user should appear in choices view (admins can find/manage test accounts)')

  console.log('PASS PostgreSQL normalized concurrent enrollment, consent transitions, Google session deletion and admin-only recovery.')
  console.log('PASS Test users excluded from students list and export; choices/enrollments unchanged.')
} finally {
  await payload.destroy()
}
