import assert from 'node:assert/strict'
import test from 'node:test'
import { createEnrollStudent } from '../students/enroll.ts'

const base = {name: 'נועה לוי', email: '  Learner@Example.com ', source: 'manual', courseIds: [2, 1, 2]}

function fixture() {
  let timestamp = '2026-11-28T12:00:00.000Z'
  const students = new Map()
  const enrollments = new Map()
  let writes = 0
  const enroll = createEnrollStudent({
    async findByEmail(email) { return students.get(email) },
    async findCourseIds(ids) { return ids.filter(id => [1, 2, 3].includes(id)) },
    async enrollmentIds(id) { return enrollments.get(id) ?? [] },
    async saveStudent(id, data) {
      writes++
      id ??= students.size + 1
      students.set(data.email, {...data, id, role: 'learner'})
      return id
    },
    async addEnrollments(id, ids) {
      writes++
      enrollments.set(id, [...(enrollments.get(id) ?? []), ...ids])
      return ids
    },
  }, () => timestamp)
  return {enroll, students, enrollments, writes: () => writes, time: value => { timestamp = value }}
}

test('creates once, normalizes email and deduplicates courses; rerun is a no-op', async () => {
  const db = fixture()
  assert.deepEqual(await db.enroll(base, {preview: true}), {action: 'create', studentId: null, addedCourseIds: [1, 2]})
  assert.equal(db.writes(), 0)
  assert.deepEqual(await db.enroll(base), {action: 'create', studentId: 1, addedCourseIds: [1, 2]})
  assert.deepEqual(await db.enroll({...base, email: 'learner@example.com'}), {action: 'unchanged', studentId: 1, addedCourseIds: []})
  assert.equal(db.writes(), 2)
  assert.equal(db.students.get('learner@example.com').marketingConsent, false)
})

test('updates profile and adds only missing enrollments while retaining omitted data', async () => {
  const db = fixture()
  await db.enroll({...base, phone: '+97255', externalIds: {smooveId: 's1', brevoId: 'b1'}})
  await assert.rejects(db.enroll({...base, source: 'csv_import', externalIds: {smooveId: 's2'}}), /אינו ניתן להחלפה/)
  const result = await db.enroll({...base, name: 'נועה כהן', courseIds: [2, 3], source: 'csv_import', externalIds: {smooveId: 's1'}})
  assert.deepEqual(result, {action: 'update', studentId: 1, addedCourseIds: [3]})
  const student = db.students.get('learner@example.com')
  assert.equal(student.name, 'נועה כהן')
  assert.equal(student.phone, '+97255')
  assert.deepEqual(student.externalIds, {smooveId: 's1', brevoId: 'b1'})
  assert.deepEqual(db.enrollments.get(1), [1, 2, 3])
})

test('unknown courses and admin email fail before writing', async () => {
  const db = fixture()
  await assert.rejects(db.enroll({...base, courseIds: [1, 100]}), /100/)
  db.students.set('learner@example.com', {id: 1, role: 'admin'})
  await assert.rejects(db.enroll(base), /חשבון ניהול/)
  assert.equal(db.writes(), 0)
})

test('consent timestamp is set on opt-in, preserved on retry and cleared on opt-out', async () => {
  const db = fixture()
  await db.enroll({...base, marketingConsent: true})
  const student = () => db.students.get('learner@example.com')
  assert.equal(student().marketingConsentAt, '2026-11-28T12:00:00.000Z')
  db.time('2026-11-29T12:00:00.000Z')
  await db.enroll({...base, marketingConsent: true})
  assert.equal(student().marketingConsentAt, '2026-11-28T12:00:00.000Z')
  await db.enroll({...base, marketingConsent: false})
  assert.equal(student().marketingConsentAt, null)
  await db.enroll({...base, marketingConsent: true})
  assert.equal(student().marketingConsentAt, '2026-11-29T12:00:00.000Z')
})

test('an enrollment import that omits consent preserves an existing opt-in and its timestamp', async () => {
  const db = fixture()
  await db.enroll({...base, marketingConsent: true})
  db.time('2026-11-29T12:00:00.000Z')
  await db.enroll({...base, source: 'csv_import', name: 'נועה כהן', courseIds: [3]})
  assert.equal(db.students.get('learner@example.com').marketingConsent, true)
  assert.equal(db.students.get('learner@example.com').marketingConsentAt, '2026-11-28T12:00:00.000Z')
})
