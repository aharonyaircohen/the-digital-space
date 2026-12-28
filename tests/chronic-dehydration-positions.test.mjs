import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {releaseChronicDehydration76OnPool} from '../deployment/release-chronic-dehydration-76.ts'
import {chronicLessonTitle} from '../courses/chronic-dehydration-presentation.ts'
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/chronic-dehydration-76.json', import.meta.url)))
const sequential = [1,2,3,4,5,6,7,8,9,10]
const production = [5,10,20,30,40,50,60,70,80,100]

function environment(t) {
  const keys = ['APP_ENV','SERVER_URL','NEXT_PUBLIC_SERVER_URL','EMAIL_SENDING_ENABLED','WAITLIST_CONVERSION_ENABLED']
  const saved = keys.map(key => process.env[key])
  t.after(() => keys.forEach((key, index) => {
    if (saved[index] === undefined) delete process.env[key]
    else process.env[key] = saved[index]
  }))
  Object.assign(process.env, {APP_ENV:'production', SERVER_URL:'https://gameofcreation.tech',
    NEXT_PUBLIC_SERVER_URL:'https://gameofcreation.tech', EMAIL_SENDING_ENABLED:'false', WAITLIST_CONVERSION_ENABLED:'false'})
}
function database(positions) {
  const course = {id:42, title:'התייבשות כרונית', slug:'chronic-dehydration-1', protected:'retained'}
  const lessons = positions.map((position, index) => ({id:100+index, course_id:42, position,
    title:`Original ${index+1} | התייבשות כרונית #${index+1}`, youtube_url:'https://example.test/video',
    state:'published', body:structuredClone(fixtures.find(f => f.position === index+1)?.before
      ?? {root:{children:[{type:'paragraph',children:[{type:'text',text:'Resource only'}]}]}})}))
  const events = []
  let backup
  const db = {
    release() {events.push('release')},
    async query(sql, values) {
      events.push(sql)
      if (sql.startsWith('SELECT 1 FROM course_release_backups')) return {rows:backup ? [{}] : []}
      if (sql.startsWith('SELECT * FROM courses')) return {rows:[structuredClone(course)]}
      if (sql.startsWith('SELECT * FROM lessons')) {
        assert.match(sql, /ORDER BY position ASC FOR UPDATE/)
        return {rows:structuredClone(lessons)}
      }
      if (sql.startsWith('INSERT INTO course_release_backups')) {
        assert.equal(backup, undefined)
        backup = {course:JSON.parse(values[1]), lessons:JSON.parse(values[2])}
      } else if (sql.startsWith('UPDATE lessons')) {
        assert.ok(backup, 'snapshot exists before every body mutation')
        assert.equal(values[0], course.id)
        assert.match(sql, /WHERE course_id=\$1 AND position=\$2$/)
        const lesson = lessons.find(row => row.position === values[1])
        assert.ok(lesson, 'update uses persisted position')
        lesson.body = JSON.parse(values[2])
      } else if (sql.startsWith('SELECT * FROM course_waitlist_configurations')) {
        // Existing later editorial configuration: leave provisioning untouched.
        return {rows:[{wording_version:'later-editorial'}]}
      } else if (!/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|SELECT pg_advisory|SELECT set_config)/.test(sql)) {
        assert.fail('Unexpected query: '+sql)
      }
      return {rows:[]}
    },
  }
  return {pool:{async connect() {return db}}, lessons, course, events, backup:() => backup}
}
for (const positions of [sequential, production]) test(`release preserves positions ${positions.join(',')} and patches logical lessons exactly`, async t => {
  environment(t)
  const db = database(positions)
  const before = structuredClone(db.lessons)
  assert.equal(await releaseChronicDehydration76OnPool(db.pool), 'applied')
  assert.deepEqual(db.backup(), {course:db.course, lessons:before})
  for (const [index, lesson] of db.lessons.entries()) {
    const expected = fixtures.find(f => f.position === index+1)?.after ?? before[index].body
    assert.deepEqual(lesson, {...before[index], body:expected}, `logical lesson ${index+1}`)
  }
  assert.deepEqual(db.lessons.map(row => row.position), positions)
  assert.ok(db.events.indexOf('COMMIT') > db.events.findIndex(sql => sql.startsWith('UPDATE lessons')))
  const after = structuredClone(db.lessons)
  const updates = db.events.filter(sql => sql.startsWith('UPDATE')).length
  assert.equal(await releaseChronicDehydration76OnPool(db.pool), 'already-applied')
  assert.deepEqual(db.lessons, after)
  assert.equal(db.events.filter(sql => sql.startsWith('UPDATE')).length, updates)
})
for (const positions of [[1,2,3], [...production,110], [5,10,20,30,40,50,60,70,80,99], [1,2,3,4,5,6,7,8,9,9]]) {
  test(`release rejects incomplete or unexpected layout ${positions.join(',')} before snapshot`, async t => {
    environment(t)
    const db = database(positions)
    const before = structuredClone(db.lessons)
    await assert.rejects(releaseChronicDehydration76OnPool(db.pool), {message:'TASKS76_LESSON_POSITIONS_INVALID'})
    assert.equal(db.backup(), undefined)
    assert.deepEqual(db.lessons, before)
    assert.ok(db.events.includes('ROLLBACK'))
    assert.equal(db.events.some(sql => /^(UPDATE|INSERT)/.test(sql)), false)
  })
}
test('production presentation strips all ten terminal title suffixes', t => {
  environment(t)
  for (let n=1; n<=10; n++) assert.equal(chronicLessonTitle(`Original ${n} | התייבשות כרונית #${n}`, 'chronic-dehydration-1'), `Original ${n}`)
})
