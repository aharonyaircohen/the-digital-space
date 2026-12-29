import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {lessonValidationErrors} from '../collections/lesson-validation.mjs'
import {
  makeFullCoursePlan, assertPlanSanity, importFullCourse,
  COURSE, COURSE_ID, LEGACY_LESSON_ID, LEGACY_LESSON_TITLE, VIDEO_IDS, UNITS, FIXTURE_FILES,
  RETIRED_VIDEO_ID, ORIGIN, sha256, textBody,
} from '../staging/chronic-dehydration-full-plan.mjs'
import {APPROVED_DISCLAIMER, PREVIOUS_INTRO_BODY_HASHES, canonicalBodyJSON} from '../staging/chronic-dehydration-disclaimer.mjs'
import {connectFull, loadPlan} from '../staging/chronic-dehydration-full-import.mjs'
import {cleanSourceText, normalizeDashes, richLessonBody} from '../staging/chronic-dehydration-rich-text.mjs'

const FIXTURES_DIR = new URL('../staging/content/chronic-dehydration-1/lessons/', import.meta.url)
function fixtures() {
  const source = {}
  for (const name of readdirSync(FIXTURES_DIR)) if (name.endsWith('.md')) source[name] = readFileSync(new URL(name, FIXTURES_DIR), 'utf8')
  return source
}
const source = fixtures()
const plan = loadPlan()
const clone = value => structuredClone(value)

function fixture({course = {}, lessons, keepLegacy = true} = {}) {
  const doc = {id: COURSE_ID, ...clone(COURSE), format: 'document', ...course}
  let rows = lessons ? clone(lessons) : []
  if (keepLegacy && !rows.some(row => row.id === LEGACY_LESSON_ID)) {
    rows.unshift({id: LEGACY_LESSON_ID, course: COURSE_ID, title: LEGACY_LESSON_TITLE, state: 'draft',
      position: UNITS[1].position, youtubeUrl: null, body: clone(plan.legacy.body)})
  }
  const writes = []
  let nextId = 200
  return {
    course: doc, writes, get rows() { return rows },
    get: async path => {
      if (path.startsWith('courses?where[slug]')) return {docs: [doc], totalDocs: 1}
      if (path.startsWith(`lessons?where[course][equals]=${COURSE_ID}`)) return {docs: rows, totalDocs: rows.length}
      if (path === `courses/${COURSE_ID}?depth=0`) return doc
      throw new Error(`UNEXPECTED_GET ${path}`)
    },
    post: async (collection, data) => {
      writes.push({method: 'POST', path: collection, data: clone(data)})
      if (collection === 'lessons') {
        const created = {id: nextId++, ...clone(data)}
        rows.push(created)
        return created
      }
      throw new Error('UNEXPECTED_POST')
    },
    patch: async (path, data) => {
      writes.push({method: 'PATCH', path, data: clone(data)})
      if (path === `courses/${COURSE_ID}`) {
        if (data.state === 'published' && !rows.some(row => row.state === 'published' && row.youtubeUrl)) throw new Error('COURSE_NOT_READY')
        Object.assign(doc, clone(data)); return doc
      }
      const id = Number(path.split('/')[1])
      const row = rows.find(item => item.id === id)
      if (!row) throw new Error('MISSING_LESSON')
      Object.assign(row, clone(data))
      return row
    },
  }
}
function completed({course = {}, state = 'draft'} = {}) {
  const api = fixture({course: {format: 'video', ...course}, keepLegacy: false})
  for (const unit of plan.units) {
    api.rows.push({id: unit.legacyId ?? 300 + unit.index, course: COURSE_ID, title: unit.title, state,
      position: unit.position, youtubeUrl: unit.youtubeUrl, body: clone(unit.body)})
  }
  return api
}

test('all approved files are fixtures, normalized and mapped exactly once', () => {
  assert.equal(FIXTURE_FILES.length, 11)
  assert.deepEqual(Object.keys(source).sort(), [...FIXTURE_FILES].sort())
  assert.equal(plan.units.length, 10)
  assert.deepEqual(Object.values(source).flatMap(text => [...text].filter(char => char === '\u2013' || char === '\u2014')), [])
  assert.ok(Object.values(source).some(text => text.includes('\u05be')))
  const videos = plan.units.map(unit => unit.youtubeUrl?.split('/').pop() ?? null)
  assert.deepEqual(videos, [...VIDEO_IDS, null])
  assert.equal(new Set(videos.slice(0, 9)).size, 9)
  assert.ok(!videos.includes(RETIRED_VIDEO_ID))
  assert.deepEqual(plan.units.map(unit => unit.title), UNITS.map(unit => unit.title))
  assert.deepEqual(plan.units.map(unit => unit.position), [5, 10, 20, 30, 40, 50, 60, 70, 80, 100])
  assert.ok(plan.units[0].source.includes(APPROVED_DISCLAIMER))
  assert.equal(plan.units[9].youtubeUrl, null)
  assert.equal(plan.course.format, 'video')
  assert.equal(plan.course.description, '[ממתין לתבנית מעו"ד]')
})

test('no lesson silently skips a source file: every file is present in its unit body', () => {
  for (const unit of plan.units) {
    for (const name of unit.files) {
      const piece = cleanSourceText(source[name])
      assert.ok(unit.canonical.includes(piece), `${name} missing from ${unit.key}`)
      assert.ok(piece.length > 100)
    }
    assert.equal(unit.sourceSha256, sha256(unit.source))
  }
  const combined = plan.units[1]
  assert.ok(combined.canonical.includes(cleanSourceText(source['01-what-is-chronic-dehydration.md'])))
  assert.ok(combined.canonical.includes(cleanSourceText(source['02-how-the-term-was-born.md'])))
  assert.ok(combined.source.includes('ד"ר באטמן') && combined.source.includes('סיפורו של האיש'))
})

test('approved em/en dashes normalize to hyphen while Hebrew maqaf survives', () => {
  const tampered = {...source, '10-further-reading.md': 'שורה א\u2014ב\u2013ג\u05beד'}
  const built = makeFullCoursePlan(tampered)
  assert.equal(built.units[9].source, 'שורה א-ב-ג\u05beד')
  assert.ok(!built.units[9].source.includes('\u2013') && !built.units[9].source.includes('\u2014'))
  assert.equal(normalizeDashes('a\u2014b\u2013c'), 'a-b-c')
})

test('plan fails closed on missing files, retired video, duplicate positions and title drift', () => {
  const missing = {...source}
  delete missing['07-signs-in-body-and-mind.md']
  assert.throws(() => makeFullCoursePlan(missing), /MISSING_FIXTURE/)
  const bad = clone(plan)
  bad.units[5].youtubeUrl = `https://youtu.be/${RETIRED_VIDEO_ID}`
  assert.throws(() => assertPlanSanity(bad), /RETIRED_VIDEO/)
  const duplicate = clone(plan)
  duplicate.units[2].position = duplicate.units[1].position
  assert.throws(() => assertPlanSanity(duplicate), /POSITION_COLLISION/)
  const drifted = clone(plan)
  drifted.units[3].title = 'כותרת אחרת'
  assert.throws(() => assertPlanSanity(drifted), /TITLE_MISMATCH/)
  const dropped = clone(plan)
  dropped.units.pop()
  assert.throws(() => assertPlanSanity(dropped), /UNIT_COUNT/)
})

test('apply upgrades the sample in place, is idempotent and never deletes', async () => {
  const api = fixture()
  const result = await importFullCourse(api, plan)
  assert.equal(result.lessonCount, 10)
  assert.equal(result.writes, 11) // course format + lesson10 body/video + 9 creates
  assert.ok(result.lessonIds.includes(LEGACY_LESSON_ID))
  assert.deepEqual(api.writes.filter(write => write.method === 'DELETE'), [])
  assert.deepEqual(api.writes[0], {method: 'PATCH', path: 'courses/4', data: {format: 'video'}})
  const lesson10 = api.writes.find(write => write.path === 'lessons/10')
  assert.deepEqual(lesson10.data.body, plan.units[1].body)
  assert.equal(lesson10.data.youtubeUrl, `https://youtu.be/${VIDEO_IDS[1]}`)
  const again = await importFullCourse(api, plan)
  assert.equal(again.writes, 0)
  assert.equal(api.rows.length, 10)
  assert.equal(await importFullCourse(api, plan, {verifyOnly: true}).then(value => value.writes), 0)
})

test('publishing is a separate staging-only action and is idempotent', async () => {
  const api = fixture()
  await importFullCourse(api, plan)
  const published = await importFullCourse(api, plan, {publish: true})
  assert.equal(published.state, 'published')
  assert.equal(published.writes, 11) // course + ten lesson states
  assert.equal(api.course.state, 'published')
  assert.ok(api.rows.every(row => row.state === 'published'))
  assert.equal((await importFullCourse(api, plan, {publish: true})).writes, 0)
  assert.equal((await importFullCourse(api, plan, {verifyOnly: true})).writes, 0)
})

test('collisions and incomplete targets fail before any write', async () => {
  const cases = [
    () => fixture({course: {description: 'changed'}}),
    () => fixture({course: {id: 5}, keepLegacy: false}),
    () => fixture({course: {format: 'something'}}),
    () => fixture({keepLegacy: false}),
    () => fixture({lessons: [{id: 400, course: COURSE_ID, title: 'זר', state: 'draft', position: 3, youtubeUrl: null, body: plan.units[0].body}]}),
    () => {
      const api = fixture()
      api.rows.find(row => row.id === LEGACY_LESSON_ID).youtubeUrl = `https://youtu.be/${RETIRED_VIDEO_ID}`
      return api
    },
    () => {
      const api = fixture()
      api.rows.find(row => row.id === LEGACY_LESSON_ID).body = textBody('changed')
      return api
    },
    () => {
      const api = fixture()
      api.rows.find(row => row.id === LEGACY_LESSON_ID).position = 3
      return api
    },
  ]
  for (const build of cases) {
    const api = build()
    await assert.rejects(importFullCourse(api, plan))
    assert.equal(api.writes.length, 0)
  }
  const partial = fixture()
  await assert.rejects(importFullCourse(partial, plan, {verifyOnly: true}), /INCOMPLETE_COURSE/)
  assert.equal(partial.writes.length, 0)
  const published = completed({state: 'published'})
  assert.equal((await importFullCourse(published, plan, {verifyOnly: true})).writes, 0)
})

test('a failed create never triggers updates, retries or rollback deletes', async () => {
  const api = fixture()
  api.post = async (collection, data) => {api.writes.push({method: 'POST', path: collection, data}); throw new Error('simulated')}
  await assert.rejects(importFullCourse(api, plan), /simulated/)
  assert.deepEqual(api.writes.map(write => write.method), ['PATCH', 'POST'])
})

test('written-only final unit validates in a video course; malformed videos never do', () => {
  const hasText = unit => Boolean(unit?.body?.root?.children?.length)
  const validVideoId = `https://youtu.be/${VIDEO_IDS[0]}`
  const check = (format, videoId, hasVideoUrl, unit) => lessonValidationErrors(format, {
    videoId, hasVideoUrl, hasText: hasText(unit),
  })
  assert.deepEqual(check('video', null, false, plan.units[9]), {invalidVideo: false, missingText: false})
  assert.deepEqual(check('video', VIDEO_IDS[0], true, plan.units[0]), {invalidVideo: false, missingText: false})
  assert.deepEqual(check('video', null, true, plan.units[0]), {invalidVideo: true, missingText: false})
  assert.deepEqual(check('video', null, false, null), {invalidVideo: true, missingText: false})
  assert.deepEqual(check('document', null, false, null), {invalidVideo: false, missingText: true})
  assert.deepEqual(check('document', null, false, plan.units[0]), {invalidVideo: false, missingText: false})
  assert.ok(validVideoId.startsWith('https://youtu.be/'))
  assert.ok(!plan.units.some(unit => (unit.youtubeUrl ?? '').includes(RETIRED_VIDEO_ID)))
})

test('transport pins origin, login and exact planned reads/writes only', async () => {
  const calls = []
  const fetcher = async (url, options) => {
    calls.push({url, options})
    const body = options.body ? JSON.parse(options.body) : null
    const json = options.method === 'POST' && url.pathname.endsWith('/login')
      ? {user: {id: 100, role: 'admin', testUser: true}, token: '[REDACTED]'}
      : url.pathname.includes('/courses') && options.method === 'GET' ? {docs: [], totalDocs: 0}
        : url.pathname.includes('/lessons') && options.method === 'GET'
          ? {docs: [{id: LEGACY_LESSON_ID, course: COURSE_ID}], totalDocs: 1}
          : {doc: {id: 999, ...body}}
    return {ok: true, json: async () => json}
  }
  const api = await connectFull(plan, {email: 'qa@example.test', password: '[REDACTED]'}, {fetcher})
  await api.get('courses?where[slug][in]=chronic-dehydration,chronic-dehydration-1&depth=0&limit=2')
  await api.get(`lessons?where[course][equals]=${COURSE_ID}&depth=0&limit=50`)
  await api.get(`courses/${COURSE_ID}?depth=0`)
  await api.patch(`courses/${COURSE_ID}`, {format: 'video'})
  await api.patch(`lessons/${LEGACY_LESSON_ID}`, {body: plan.units[1].body})
  const publisher = await connectFull(plan, {email: 'qa@example.test', password: '[REDACTED]'}, {publish: true, fetcher})
  await publisher.patch(`lessons/${LEGACY_LESSON_ID}`, {state: 'published'})
  const firstCount = calls.length
  for (const [method, path, data] of [
    ['GET', 'users/4', undefined],
    ['GET', 'enrollments', undefined],
    ['POST', 'enrollments', {}],
    ['POST', 'courses', COURSE],
    ['POST', 'lessons', {...plan.units[0], course: 1}],
    ['POST', 'lessons', {...plan.units[0], course: COURSE_ID, title: 'changed'}],
    ['PATCH', 'courses/1', {state: 'published'}],
    ['PATCH', `lessons/${LEGACY_LESSON_ID}`, {body: textBody('changed')}],
    ['PATCH', `lessons/${LEGACY_LESSON_ID}`, {state: 'published'}], // publish mode off
    ['GET', `lessons/${LEGACY_LESSON_ID}?depth=0`, undefined],
  ]) await assert.rejects(api[method.toLowerCase()](path, data), /REQUEST_BLOCKED/)
  assert.equal(api.delete, undefined, 'no delete verb is exposed')
  assert.equal(calls.length, firstCount)
  assert.ok(calls.every(call => call.url.origin === ORIGIN && call.options.redirect === 'error'))
})

test('learner UI renders full copy beside video and permits the written closing unit', () => {
  const videoCourse = readFileSync(new URL('../app/(learner)/_components/video-course.tsx', import.meta.url), 'utf8')
  assert.match(videoCourse, /body\?: Lesson\['body'\]/)
  assert.match(videoCourse, /<LessonBody body=\{selected\.body\} title=\{selected\.title\} resourceLabels=\{resourceLabels\} preserveHeadings=\{preserveBodyHeadings\} afterMedia \/>/)
  assert.match(videoCourse, /<VideoThumbnail videoId=\{lesson\.videoId\} width=\{80\} \/>/)
  const lessonPage = readFileSync(new URL('../app/(learner)/learn/[courseId]/[lessonId]/page.tsx', import.meta.url), 'utf8')
  assert.match(lessonPage, /if \(youtubeVideoId\(lessons\[index\]\.youtubeUrl\)\) redirect/)
  assert.match(lessonPage, /if \(!lessons\[index\]\.body\?\.root\?\.children\?\.length\) notFound\(\)/)
  const learnerData = readFileSync(new URL('../app/(learner)/_components/learner-data.ts', import.meta.url), 'utf8')
  assert.match(learnerData, /youtubeUrl: true, body: true/)
  const coursePage = readFileSync(new URL('../app/(learner)/learn/[courseId]/page.tsx', import.meta.url), 'utf8')
  assert.match(coursePage, /if \(!videoLessons\.some\(\(\{id\}\) => id === initialLessonId\)\) notFound\(\)/)
  assert.match(coursePage, /writtenIds\.includes\(initialLessonId\)/)
})

test('all collisions reject before any mutation, including repeated unit and hidden attachments', async () => {
  for (const change of [
    api => {api.rows.push({...clone(api.rows[0]), id: 501})},
    api => {api.rows[0].attachment = 500},
    api => {api.rows[0].publishAt = '2099-01-01T00:00:00.000Z'},
    api => {api.course.state = 'unexpected'},
    api => {api.course.archivedAt = '2026-01-01'},
    api => {api.course.catalog = {display:'open'}},
    api => {api.rows[0].archivedAt = '2026-01-01'},
  ]) {
    const api = fixture(); change(api)
    await assert.rejects(importFullCourse(api, plan))
    assert.equal(api.writes.length, 0)
  }
  const api = completed()
  await assert.rejects(importFullCourse(api, plan, {verifyOnly: true, publish: true}), /VERIFY_CANNOT_PUBLISH/)
  assert.equal(api.writes.length, 0)
})

test('publication satisfies actual CMS readiness ordering and never publishes an incomplete course', async () => {
  const api = fixture()
  await importFullCourse(api, plan, {publish: true})
  const coursePublish = api.writes.findIndex(write => write.path === 'courses/4' && write.data.state === 'published')
  const lessonPublishes = api.writes.flatMap((write, index) => write.path.startsWith('lessons/') && write.data.state === 'published' ? [index] : [])
  assert.equal(lessonPublishes.length, 10)
  assert.ok(lessonPublishes.every(index => index < coursePublish))
})

test('lesson10 upgrades its approved legacy title to the normalized authoritative video title', async () => {
  const api = fixture()
  assert.equal(api.rows[0].title, LEGACY_LESSON_TITLE)
  await importFullCourse(api, plan)
  assert.equal(api.rows.find(row => row.id === 10).title,
    'מהי התייבשות כרונית - ומאיפה בכלל נולד המושג הזה? | התייבשות כרונית #1')
  assert.equal(plan.units[5].title,
    'התייבשות תוך-תאית - כשהגוף מלא נוזלים והתא עדיין צמא | התייבשות כרונית #5')
})

test('runtime source manifest rejects copy tampering and missing or extra fixtures', async () => {
  const {verifyFixtures} = await import('../staging/chronic-dehydration-full-import.mjs')
  const manifest = JSON.parse(readFileSync(new URL('../staging/content/chronic-dehydration-1/lessons/manifest.json', import.meta.url)))
  assert.doesNotThrow(() => verifyFixtures(source, manifest))
  assert.throws(() => verifyFixtures({...source, '00-intro.md': source['00-intro.md'] + 'changed'}, manifest), /SOURCE_HASH_MISMATCH/)
  assert.throws(() => verifyFixtures({...source, 'extra.md': 'changed'}, manifest), /SOURCE_HASH_MISMATCH/)
  const missing = {...source}; delete missing['10-further-reading.md']
  assert.throws(() => verifyFixtures(missing, manifest), /SOURCE_HASH_MISMATCH/)
})

test('approved disclaimer replaces the entire previous block with no lesson placeholders', () => {
  const intro = source['00-intro.md']
  const disclaimer = intro.split('\n\n').slice(1, 5).join('\n\n')
  assert.equal(disclaimer, APPROVED_DISCLAIMER)
  assert.doesNotMatch(disclaimer, /[\u2013\u2014]/u)
  for (const unit of plan.units) {
    assert.doesNotMatch(unit.source + JSON.stringify(unit.body), /PLACEHOLDER/i)
  }
  assert.ok(plan.units[0].canonical.includes(cleanSourceText(APPROVED_DISCLAIMER)))
  assert.doesNotMatch(intro, /איני נושא באחריות|אין לראות בתכנים הנאמרים|אני לא מציע כאן/)
  assert.deepEqual(VIDEO_IDS, ['LXJ6AgNIQP4','52UoYMGZsbA','cN4LXpX7xXY','f0HgEA8nhB8','Gk-D1PZQaAg','t1B5vVyOeZw','Elx6XhjDqFk','AWEpl6fwoU8','PN8Bvf1WhKk'])
  const bad = clone(plan)
  bad.units[3].source += '\nPLACEHOLDER'
  assert.throws(() => assertPlanSanity(bad), /LESSON_PLACEHOLDER/)
  const missing = clone(plan)
  missing.units[0].source = missing.units[0].source.replace(APPROVED_DISCLAIMER, '')
  assert.throws(() => assertPlanSanity(missing), /APPROVED_DISCLAIMER_MISSING/)
})

test('only the exact previous intro bodies can be upgraded; verification stays read-only', async () => {
  const previousSource = readFileSync(new URL('./fixtures/chronic-dehydration-intro-before-polish.md', import.meta.url), 'utf8')
  const previous = {rich: richLessonBody(previousSource, {extended: true}), plain: textBody(previousSource)}
  for (const body of Object.values(previous)) {
    assert.ok(PREVIOUS_INTRO_BODY_HASHES.includes(sha256(canonicalBodyJSON(body))))
    const api = completed({course: {state: 'published'}, state: 'published'})
    api.rows[0].body = JSON.parse(JSON.stringify(body, (_key, value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value))
    await assert.rejects(importFullCourse(api, plan, {verifyOnly: true}), /INCOMPLETE_COURSE/)
    assert.equal(api.writes.length, 0)
    assert.equal((await importFullCourse(api, plan)).writes, 1)
    assert.deepEqual(api.writes[0], {method: 'PATCH', path: `lessons/${api.rows[0].id}`, data: {body: plan.units[0].body}})
    assert.equal(api.rows[0].state, 'published')
    assert.equal((await importFullCourse(api, plan, {verifyOnly: true})).writes, 0)
    const tampered = completed()
    tampered.rows[0].body = clone(body)
    tampered.rows[0].body.root.children.push(clone(body.root.children[0]))
    await assert.rejects(importFullCourse(tampered, plan), /LESSON_BODY_COLLISION/)
    assert.equal(tampered.writes.length, 0)
    const wrongUnit = completed()
    wrongUnit.rows[1].body = clone(body)
    await assert.rejects(importFullCourse(wrongUnit, plan), /LESSON_BODY_COLLISION/)
    assert.equal(wrongUnit.writes.length, 0)
  }
})
