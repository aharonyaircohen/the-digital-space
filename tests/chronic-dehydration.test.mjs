import {richBodyText, cleanSourceText} from '../staging/chronic-dehydration-rich-text.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {makePlan, bodyText, textBody, importSample, requireSafeId, sha256} from '../staging/chronic-dehydration-plan.mjs'
import {assertHosting, assertAdmin, connect} from '../staging/chronic-dehydration-import.mjs'

const source = readFileSync(new URL('../staging/content/chronic-dehydration-1/course1-units.md', import.meta.url))
const plan = makePlan(source)
function fixture(course, lessons = []) {
  const writes = []
  return {writes,
    get: async path => path.startsWith('courses?')
      ? {docs: course ? [course] : [], totalDocs: course ? 1 : 0}
      : {docs: lessons, totalDocs: lessons.length},
    post: async (collection, body) => {
      writes.push({collection, body})
      return {id: collection === 'courses' ? 100 : 200, ...structuredClone(body)}
    },
  }
}
const course = {id: 100, ...plan.course}
const lesson = {id: 200, ...plan.lesson, course: 100}

test('lesson is the exact original lesson 1 slice, with no introduction or unit 2', () => {
  const text = source.toString('utf8')
  // Independent boundaries: the lesson heading after the unit1 wrapper, through
  // the byte immediately preceding the unit2 wrapper. Never trim whitespace.
  const unit1 = text.split('# יחידה 1: מהי התייבשות כרונית\n')[1].split('<!--UNITS-ADDED-->')[0]
  const expected = unit1.slice(unit1.indexOf('## שיעור 1:'))
  assert.equal(plan.lessonText, expected)
  assert.equal(richBodyText(plan.lesson.body), cleanSourceText(expected))
  assert.ok(expected.startsWith('## שיעור 1: מהי התייבשות כרונית\n'))
  assert.ok(!expected.includes('יחידה 2'))
  assert.ok(!expected.includes('הקדמה'))
  assert.equal(plan.course.description, '[ממתין לתבנית מעו"ד]')
  assert.equal(sha256(plan.lessonText), plan.lessonSha256)
})
test('source tampering fails before import; exact Unicode and whitespace roundtrip', () => {
  assert.throws(() => makePlan(Buffer.concat([source, Buffer.from(' ')])), /SOURCE_HASH/)
  for (const text of ['עברית —  \n\n**טקסט** \\-\n', '\n\n', '']) assert.equal(bodyText(textBody(text)), text)
  assert.throws(() => bodyText({root: {children: []}}), /INVALID_BODY/)
})
test('creates exactly one draft course and one draft lesson', async () => {
  const api = fixture()
  const result = await importSample(api, plan)
  assert.equal(result.writes, 2)
  assert.equal(result.lessonCount, 1)
  assert.deepEqual(api.writes.map(write => write.collection), ['courses', 'lessons'])
  assert.deepEqual(api.writes[0].body, plan.course)
  assert.deepEqual(api.writes[1].body, {...plan.lesson, course: 100})
})
test('complete target is read-only and partial target safely resumes', async () => {
  const complete = fixture(course, [lesson])
  assert.equal((await importSample(complete, plan)).writes, 0)
  assert.deepEqual(complete.writes, [])
  const partial = fixture(course)
  assert.equal((await importSample(partial, plan)).writes, 1)
  assert.equal(partial.writes[0].collection, 'lessons')
})
test('verify never writes, and mismatches or extra lessons fail before writes', async () => {
  for (const api of [fixture(), fixture(course), fixture({...course, state: 'published'}, [lesson]),
    fixture(course, [lesson, {...lesson, id: 201}]), fixture(course, [{...lesson, body: textBody('changed')}]),
    fixture(course, [{...lesson, course: 101}]), fixture(course, [{...lesson, publishAt: '2027-01-01'}]),
    fixture({...course, id: 1}, [lesson])]) {
    await assert.rejects(importSample(api, plan, {verifyOnly: true}))
    assert.deepEqual(api.writes, [])
  }
  for (const api of [fixture({...course, title: 'collision'}), fixture(course, [{...lesson, state: 'published'}])]) {
    await assert.rejects(importSample(api, plan))
    assert.deepEqual(api.writes, [])
  }
})
test('create failure never triggers updates, retries or rollback deletes', async () => {
  const api = fixture()
  api.post = async (collection) => {api.writes.push(collection); throw new Error('simulated')}
  await assert.rejects(importSample(api, plan), /simulated/)
  assert.deepEqual(api.writes, ['courses'])
})
test('protected IDs, non-test admins and unsafe hosting are rejected', () => {
  for (const id of [1, 2, 3, 17530, 17532, '100', NaN, -1]) assert.throws(() => requireSafeId(id))
  assert.doesNotThrow(() => assertAdmin({id: 100, role: 'admin', testUser: true}))
  for (const user of [{id: 4, role: 'admin', testUser: true}, {id: 100, role: 'admin'},
    {id: 100, role: 'learner', testUser: true}, {id: 100, role: 'admin', testUser: true, disabled: true}]) {
    assert.throws(() => assertAdmin(user))
  }
  const service = {id: 'srv-dc3hk5gu01pc73emb7n0', branch: 'develop', url: 'https://course-hub-private-preview.onrender.com'}
  const env = {APP_ENV: 'staging', EMAIL_SENDING_ENABLED: 'false'}
  assert.doesNotThrow(() => assertHosting(service, env))
  for (const override of [{id: 'prod'}, {branch: 'main'}, {url: 'https://tdspace.onrender.com'}]) {
    assert.throws(() => assertHosting({...service, ...override}, env))
  }
  assert.throws(() => assertHosting(service, {...env, EMAIL_SENDING_ENABLED: 'true'}))
  assert.throws(() => assertHosting(service, {...env, APP_ENV: 'production'}))
})
test('REST transport blocks other writes and pins origin and redirect policy', async () => {
  const calls = []
  const fetcher = async (url, options) => {
    calls.push({url, options})
    return {ok: true, json: async () => url.pathname.endsWith('/login')
      ? {user: {id: 100, role: 'admin', testUser: true}, token: 'test-token'} : {docs: [], totalDocs: 0}}
  }
  const api = await connect(plan, {email: 'qa@example.test', password: 'synthetic'}, fetcher)
  for (const [path, data] of [['users', {}], ['enrollments', {}], ['courses/1', plan.course],
    ['courses', {...plan.course, state: 'published'}], ['lessons', {...plan.lesson, course: 1}],
    ['lessons', {...plan.lesson, course: 100, title: 'changed'}]]) {
    await assert.rejects(api.post(path, data))
  }
  await assert.rejects(api.get('../users'))
  assert.equal(calls.length, 1)
  await api.get('courses?limit=1')
  for (const {url, options} of calls) {
    assert.equal(url.origin, 'https://course-hub-private-preview.onrender.com')
    assert.equal(options.redirect, 'error')
  }
})

test('import recognizes both slug names and rejects a collision before writes', async () => {
  const legacy = fixture({...course, slug: 'chronic-dehydration-1'}, [lesson])
  assert.equal((await importSample(legacy, plan)).writes, 0)
  assert.deepEqual(legacy.writes, [])
  const collision = fixture()
  collision.get = async () => ({docs:[course, {...course, id:101, slug:'chronic-dehydration-1'}], totalDocs:2})
  await assert.rejects(importSample(collision, plan), /COURSE_COLLISION/)
  assert.deepEqual(collision.writes, [])
})
