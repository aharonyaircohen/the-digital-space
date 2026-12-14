import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {makePlan, textBody, verifyLesson} from '../staging/chronic-dehydration-plan.mjs'
import {richLessonBody, richBodyText, cleanSourceText} from '../staging/chronic-dehydration-rich-text.mjs'
import {formatSample, connectFormatter} from '../staging/chronic-dehydration-format.mjs'
const plan = makePlan(readFileSync(new URL('../staging/content/chronic-dehydration-1/course1-units.md', import.meta.url)))
function fixture() {
  const course = {id: 4, ...plan.course}
  const lesson = {id: 10, course: 4, ...plan.lesson, body: textBody(plan.lessonText)}
  const writes = []
  return {course, lesson, writes,
    get: async path => path.startsWith('courses/') ? course : path.startsWith('lessons/') ? lesson : {docs: [lesson], totalDocs: 1},
    patch: async (path, data) => {writes.push({path, data}); Object.assign(lesson, data)},
  }
}
test('approved text retains every word and punctuation in semantic rich text', () => {
  const sourceClean = plan.lessonText.split('\n').filter(line => line !== '---').map(line =>
    line.replace(/^#{2,3} /u, '').replace(/\*\*/gu, '').replace(/\\-/gu, '-')).join(' ').replace(/\s+/gu, ' ').trim()
  assert.equal(richBodyText(plan.lesson.body), sourceClean)
  assert.equal(cleanSourceText(plan.lessonText), sourceClean)
  const blocks = plan.lesson.body.root.children
  assert.deepEqual(blocks.filter(n => n.type === 'heading').map(n => n.tag), ['h2', 'h3', 'h3'])
  assert.equal(blocks.filter(n => n.type === 'horizontalrule').length, 4)
  assert.equal(blocks[0].children[0].text, 'שיעור 1: מהי התייבשות כרונית')
  assert.ok(blocks.some(n => n.children?.some(c => c.format === 1)))
  assert.doesNotMatch(sourceClean, /##|\*\*|---|\\-/u)
  assert.throws(() => richLessonBody('unhandled *italic*'), /UNSUPPORTED_MARKUP/)
})
test('verify is read-only, apply patches body only, repeat is no-op; importer accepts both formats', async () => {
  const api = fixture()
  // JSONB may return keys in a different order than the source object.
  const reorder = value => Array.isArray(value) ? value.map(reorder) : value && typeof value === 'object' ?
    Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)])) : value
  api.lesson.body = reorder(api.lesson.body)
  verifyLesson(api.lesson, 4, plan)
  assert.deepEqual(await formatSample(api, plan), {writes: 0, formatted: false})
  assert.equal(api.writes.length, 0)
  assert.deepEqual(await formatSample(api, plan, {verifyOnly: false}), {writes: 1, formatted: true})
  assert.deepEqual(api.writes, [{path: 'lessons/10', data: {body: plan.lesson.body}}])
  assert.deepEqual(await formatSample(api, plan, {verifyOnly: false}), {writes: 0, formatted: true})
  verifyLesson(api.lesson, 4, plan)
})
test('refuses wrong IDs, body changes, published courses and extra lessons before writing', async () => {
  for (const change of [api => {api.course.id = 1}, api => {api.lesson.id = 11}, api => {api.lesson.course = 3},
    api => {api.course.state = 'published'}, api => {api.lesson.body = textBody('changed')},
    api => {const get = api.get; api.get = path => path.includes('where') ? {docs: [api.lesson], totalDocs: 2} : get(path)}]) {
    const api = fixture(); change(api)
    await assert.rejects(formatSample(api, plan, {verifyOnly: false}))
    assert.equal(api.writes.length, 0)
  }
})
test('formatter transport pins origin, redirects and exact body-only PATCH', async () => {
  const calls = []
  const api = await connectFormatter(plan, {email: 'qa@example.test', password: 'synthetic'}, async (url, options) => {
    calls.push({url, options})
    return {ok: true, json: async () => options.method === 'POST' ? {user: {id: 100, role: 'admin', testUser: true}, token: 'synthetic'} : {}}
  })
  for (const path of ['lessons/1', 'lessons/11', 'courses/4', 'enrollments']) await assert.rejects(api.patch(path, {body: plan.lesson.body}))
  await assert.rejects(api.patch('lessons/10', {body: textBody('changed')}))
  await assert.rejects(api.patch('lessons/10', {body: plan.lesson.body, state: 'published'}))
  await assert.rejects(api.get('users/4'))
  await api.patch('lessons/10', {body: plan.lesson.body})
  assert.equal(calls.length, 2)
  assert.ok(calls.every(c => c.url.startsWith('https://course-hub-private-preview.onrender.com/admin/api/') && c.options.redirect === 'error'))
})
