import {en} from '@payloadcms/translations/languages/en'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

import {loadChronicDehydrationPlan, verifyChronicDehydrationSources} from '../deployment/chronic-dehydration-source.mjs'

import {register} from 'tsx/esm/api'

// The production collection graph uses extensionless TS imports. Keep this
// suite compatible with both the native unit runner and --import tsx.
register()
const {insertChronicDehydration, seedChronicDehydration} = await import('../deployment/seed-chronic-dehydration.ts')
const {chronicDehydrationCourseData, isSeedCoursePublication, withSeedCoursePublication} = await import('../deployment/seed-course-publication.ts')
const {Courses, Lessons} = await import('../collections/index.ts')

const plan = loadChronicDehydrationPlan()
const email = /^- \*\*Email:\*\* `([^`]+)`/m.exec(readFileSync(new URL('../docs/testing/test-user.md', import.meta.url), 'utf8'))[1]
const course = {id: 42, ...chronicDehydrationCourseData}
const user = {id: 31, email}
const catalog = {id: 70, slug: 'site-catalog-water', state: 'draft', catalog: {display: 'comingSoon'}}
function matches(doc, where) {
  if (where.and) return where.and.every(condition => matches(doc, condition))
  return Object.entries(where).every(([key, condition]) => condition.in ? condition.in.includes(doc[key]) : doc[key] === condition.equals)
}
function database(initial = {}) {
  const rows = structuredClone({courses: [catalog], lessons: [], users: [user], enrollments: [], ...initial})
  const writes = []
  const events = []
  let snapshot
  const req = {transactionID: 'seed-tx'}
  const payload = {
    config: {i18n: {fallbackLanguage: 'en', supportedLanguages: {en}}, admin: {user: 'users'}},
    db: {
      sessions: {'seed-tx': {db: {async execute() {events.push('lock')}}}},
      async beginTransaction() {snapshot = structuredClone(rows); events.push('begin'); return 'seed-tx'},
      async commitTransaction(id) {assert.equal(id, 'seed-tx'); events.push('commit')},
      async rollbackTransaction(id) {assert.equal(id, 'seed-tx'); Object.assign(rows, snapshot); events.push('rollback')},
    },
    async find({collection, where, req: passed}) {
      assert.equal(passed.transactionID, 'seed-tx')
      assert.equal(passed.payload ?? payload, payload)
      const docs = rows[collection].filter(doc => matches(doc, where))
      return {docs: structuredClone(docs), totalDocs: docs.length}
    },
    async findByID({collection, id}) {return rows[collection].find(doc => doc.id === id)},
    async create({collection, data, req: passed}) {
      assert.equal(passed.transactionID, 'seed-tx')
      assert.ok(['courses', 'lessons', 'enrollments'].includes(collection))
      if (collection === 'courses') {
        assert.equal(isSeedCoursePublication(passed, data), true)
        // Execute the actual readiness hook, not just a permissive fake create.
        await Courses.hooks.beforeChange[0]({data, operation: 'create', req: passed})
      }
      if (collection === 'lessons') await Lessons.hooks.beforeValidate[0]({data, req: {...passed, payload}})
      const doc = {id: 100 + writes.length, ...structuredClone(data)}
      rows[collection].push(doc)
      writes.push({collection, data: structuredClone(data)})
      return doc
    },
    async update() {assert.fail('No updates authorized')},
    async delete() {assert.fail('No deletes authorized')},
  }
  req.payload = payload
  return {payload, req, rows, writes, events}
}

test('first run creates exactly the approved course, 10 published units and one enrollment', async () => {
  const db = database()
  const result = await insertChronicDehydration(db.payload, db.req)
  assert.deepEqual(result, {courses: 1, lessons: 10, enrollments: 1, enrollment: 'inserted'})
  assert.deepEqual(db.rows.courses[0], catalog)
  assert.deepEqual(db.rows.courses[1], {id: 100, ...chronicDehydrationCourseData})
  assert.deepEqual(db.rows.lessons.map(doc => doc.position), [5, 10, 20, 30, 40, 50, 60, 70, 80, 100])
  for (const [index, lesson] of db.rows.lessons.entries()) {
    assert.equal(lesson.state, 'published')
    assert.equal(lesson.course, 100)
    assert.equal(lesson.title, plan.units[index].title)
    assert.equal(lesson.youtubeUrl, plan.units[index].youtubeUrl)
    assert.deepEqual(lesson.body, plan.units[index].body)
  }
  assert.match(JSON.stringify(db.rows.lessons[9].body), /https:\/\/www.facebook.com\/share\/v\/1BgDN6cGSn\//)
  assert.match(JSON.stringify(db.rows.lessons[9].body), /https:\/\/youtu.be\/cLZEEOZlTzo/)
  assert.deepEqual(db.rows.users, [user])
  assert.deepEqual(db.rows.enrollments, [{id: 111, course: 100, user: user.id}])
  assert.equal(isSeedCoursePublication(db.req, chronicDehydrationCourseData), false)
})

test('second run performs zero inserts, updates or deletes', async () => {
  const db = database()
  await insertChronicDehydration(db.payload, db.req)
  const before = structuredClone(db.rows)
  const count = db.writes.length
  assert.deepEqual(await insertChronicDehydration(db.payload, db.req),
    {courses: 0, lessons: 0, enrollments: 0, enrollment: 'already-active'})
  assert.equal(db.writes.length, count)
  assert.deepEqual(db.rows, before)
})

test('partial state preserves edited/draft/archived records and unrelated courses and users', async () => {
  const existingCourse = {...course, title: 'Editor title', state: 'draft', archivedAt: '2026-01-01'}
  const existing = [{id: 1, course: course.id, position: 5, title: 'Edited intro', state: 'draft'},
    {id: 2, course: course.id, position: 100, body: {retained: true}, archivedAt: '2026-01-01'},
    {id: 3, course: 999, position: 10, title: 'Other course lesson'}]
  const otherEnrollment = {id: 9, course: 999, user: 777}
  const db = database({courses: [catalog, existingCourse], lessons: existing, enrollments: [otherEnrollment]})
  const result = await insertChronicDehydration(db.payload, db.req)
  assert.equal(result.courses, 0)
  assert.equal(result.lessons, 8)
  assert.deepEqual(db.rows.courses, [catalog, existingCourse])
  assert.deepEqual(db.rows.lessons.slice(0, 3), existing)
  assert.deepEqual(db.rows.enrollments[0], otherEnrollment)
})

test('missing learner cleanly skips enrollment and never creates a user', async () => {
  const db = database({users: [{id: 88, email: 'unrelated@example.test'}]})
  const result = await insertChronicDehydration(db.payload, db.req)
  assert.equal(result.enrollments, 0)
  assert.equal(result.enrollment, 'missing-user')
  assert.equal(result.lessons, 10)
  assert.deepEqual(db.rows.users, [{id: 88, email: 'unrelated@example.test'}])
})

for (const revokedAt of [null, '2026-01-01']) test(`existing enrollment is untouched; revoked=${Boolean(revokedAt)}`, async () => {
  const enrollment = {id: 5, course: course.id, user: user.id, revokedAt}
  const db = database({courses: [catalog, course], enrollments: [enrollment]})
  const result = await insertChronicDehydration(db.payload, db.req)
  assert.equal(result.enrollments, 0)
  assert.equal(result.enrollment, revokedAt ? 'revoked-preserved' : 'already-active')
  assert.deepEqual(db.rows.enrollments, [enrollment])
})

test('ordinary published creates and forged serialized context still fail readiness', async () => {
  for (const context of [{}, {seedCoursePublication: true}]) {
    await assert.rejects(Courses.hooks.beforeChange[0]({data: chronicDehydrationCourseData,
      operation: 'create', req: {context, transactionID: 'seed-tx'}}), /Save a draft/)
  }
})

test('publication grant is transaction-only, exact-data-only, and removed after errors', async () => {
  await assert.rejects(withSeedCoursePublication({}, async () => {}), /requires a transaction/)
  const req = {transactionID: 'seed-tx'}
  await assert.rejects(withSeedCoursePublication(req, async () => {
    assert.equal(isSeedCoursePublication(req, chronicDehydrationCourseData), true)
    for (const changed of [{slug: 'site-catalog-water'}, {catalog: {display: 'open'}}, {title: 'Unapproved'}, {archivedAt: '2026-01-01'}]) {
      assert.equal(isSeedCoursePublication(req, {...chronicDehydrationCourseData, ...changed}), false)
    }
    throw new Error('injected')
  }), /injected/)
  assert.equal(isSeedCoursePublication(req, chronicDehydrationCourseData), false)
})

test('transaction holds the advisory lock through all inserts and commits once', async () => {
  const db = database()
  const result = await seedChronicDehydration(db.payload)
  assert.equal(result.lessons, 10)
  assert.deepEqual(db.events, ['begin', 'lock', 'commit'])
})

test('mid-seed failure rolls back every new row and propagates a startup failure', async () => {
  const db = database()
  const before = structuredClone(db.rows)
  const create = db.payload.create
  db.payload.create = args => {
    if (args.collection === 'lessons' && args.data.position === 30) throw new Error('injected')
    return create(args)
  }
  await assert.rejects(seedChronicDehydration(db.payload), /injected/)
  assert.deepEqual(db.rows, before)
  assert.deepEqual(db.events, ['begin', 'lock', 'rollback'])
})

test('missing transaction support refuses before any writes', async () => {
  const db = database()
  db.payload.db.beginTransaction = async () => null
  await assert.rejects(seedChronicDehydration(db.payload), /requires a transaction/)
  assert.equal(db.writes.length, 0)
})


test('pinned source verification rejects changed bytes, missing files and extra files', () => {
  const directory = new URL('../staging/content/chronic-dehydration-1/lessons/', import.meta.url)
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8'))
  const fixtures = Object.fromEntries(Object.keys(manifest.files).map(name => [name, readFileSync(new URL(name, directory), 'utf8')]))
  verifyChronicDehydrationSources(fixtures, manifest)
  assert.throws(() => verifyChronicDehydrationSources({...fixtures, '00-intro.md': 'changed'}, manifest), /SOURCE_HASH_MISMATCH/)
  const missing = {...fixtures}
  delete missing['00-intro.md']
  assert.throws(() => verifyChronicDehydrationSources(missing, manifest), /SOURCE_FILE_MISMATCH/)
  assert.throws(() => verifyChronicDehydrationSources({...fixtures, 'extra.md': 'extra'}, manifest), /SOURCE_FILE_MISMATCH/)
})

test('Payload checkbox defaults do not prevent the exact hidden-course seed grant', async () => {
  const req = {transactionID: 'seed-tx'}
  await withSeedCoursePublication(req, async () => {
    assert.equal(isSeedCoursePublication(req, {...chronicDehydrationCourseData,
      catalog: {display: 'hidden', listed: false}}), true)
  })
})


test('release seed creates only new 1..10 positions, skips enrollments and preserves all existing rows on replay', async () => {
  const db = database()
  const result = await seedChronicDehydration(db.payload, {release76:true})
  assert.equal(result.lessons,10)
  assert.equal(result.enrollments,0)
  assert.deepEqual(db.rows.lessons.map(row=>row.position),[1,2,3,4,5,6,7,8,9,10])
  const before=structuredClone(db.rows), writes=db.writes.length
  await seedChronicDehydration(db.payload, {release76:true})
  assert.deepEqual(db.rows,before)
  assert.equal(db.writes.length,writes)
})

test('release seed rejects unexpected or incomplete positions before any course or lesson writes', async () => {
  for (const positions of [[5,10,20,30,40,50,60,70,80,99],[1,2,3],[1,2,3,4,5,6,7,8,9,10,11],[1,2,3,4,5,6,7,8,9,9]]) {
    const db=database({courses:[course],lessons:positions.map((position,i)=>({id:100+i,course:course.id,position}))})
    const before=structuredClone(db.rows)
    await assert.rejects(seedChronicDehydration(db.payload,{release76:true}),/TASKS76_LESSON_POSITIONS_INVALID/)
    assert.deepEqual(db.rows,before)
    assert.equal(db.writes.length,0)
  }
})


test('release seed preserves the full production position layout on repeated runs', async () => {
  const positions = [5,10,20,30,40,50,60,70,80,100]
  const lessons = plan.units.map((unit, index) => ({id: 100+index, course: course.id,
    ...unit, position: positions[index]}))
  const db = database({courses: [course], lessons})
  const before = structuredClone(db.rows)
  for (let replay = 0; replay < 2; replay++) {
    assert.deepEqual(await seedChronicDehydration(db.payload, {release76: true}),
      {courses: 0, lessons: 0, enrollments: 0, enrollment: 'release-preserved'})
    assert.deepEqual(db.rows, before)
    assert.equal(db.writes.length, 0)
  }
})

test('legacy course seed replays preserve course ID and never duplicate after slug migration', async () => {
  const db = database({courses: [{...course, slug: 'chronic-dehydration-1'}]})
  await insertChronicDehydration(db.payload, db.req)
  assert.equal(db.rows.courses.length, 1)
  assert.equal(db.rows.courses[0].id, course.id)
  assert.ok(db.rows.enrollments.every(row => row.course === course.id))
  db.rows.courses[0].slug = 'chronic-dehydration'
  const before = structuredClone(db.rows)
  await insertChronicDehydration(db.payload, db.req)
  assert.deepEqual(db.rows, before)
})

test('seed rejects both slug identities before any writes', async () => {
  const db = database({courses: [course, {...course, id: 43, slug: 'chronic-dehydration-1'}]})
  await assert.rejects(insertChronicDehydration(db.payload, db.req), /SLUG_COLLISION/)
  assert.deepEqual(db.writes, [])
})
