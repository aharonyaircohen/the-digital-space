import './register-tsx.cjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'
import {chronicLessonTitle, chronicResourceLabels, chronicReferralVisible} from '../courses/chronic-dehydration-presentation.ts'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'
import {prepareLessonResources} from '../app/(learner)/_components/lesson-resources.ts'
import {parseCourseSubmission, validateCourseSubmission, waterWaitlistProfile, waitlistCourseAllowed} from '../waitlist/course-profile.ts'
import {publicCourse, submit} from '../waitlist/postgres.ts'
const slug = 'chronic-dehydration', water = 'mayim-marvim'
function staging(t) {
  const saved = {...process.env}
  t.after(() => {for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved)})
  Object.assign(process.env, {APP_ENV: 'staging', SERVER_URL: 'https://course-hub-private-preview.onrender.com', WAITLIST_ORIGIN: 'https://course-hub-private-preview.onrender.com', WAITLIST_ENABLED: 'true', EMAIL_SENDING_ENABLED: 'false', WAITLIST_RATE_SECRET: 't'.repeat(32), WAITLIST_EXCLUDED_EMAILS: 'excluded@example.invalid'})
  for (const k of ['NEXT_PUBLIC_SERVER_URL', 'EMAIL_TEST_SEND_ENABLED', 'WAITLIST_CONVERSION_ENABLED']) delete process.env[k]
}
const text = text => ({type: 'text', text})
test('terminal suffix only; all ten ordinals remain external to titles and bodies are unchanged', t => {
  staging(t)
  for (let n = 1; n <= 10; n++) {
    const title = `Original ${n} | התייבשות כרונית #${n}`
    assert.equal(chronicLessonTitle(title, slug), `Original ${n}`)
    assert.equal(chronicLessonTitle(title, 'another-course'), title)
  }
  for (const title of ['Original | התייבשות כרונית #1 trailing', 'Original #1', 'Original | התייבשות כרונית']) assert.equal(chronicLessonTitle(title, slug), title)
  const body = {root: {children: [{type: 'heading', children: [text('Original | התייבשות כרונית #1')]}, {type: 'paragraph', children: [text('להמשך הדרך יש קורס המשך: שיטת רוויה תאית.')]}]}}
  const before = JSON.stringify(body)
  assert.deepEqual(prepareLessonResources(body, chronicResourceLabels(slug)), body)
  assert.equal(JSON.stringify(body), before)
})
test('all exact resource URLs are labeled for link/autolink cards; held and unknown links retain labels and bodies', t => {
  staging(t)
  const labels = chronicResourceLabels(slug)
  for (const type of ['link', 'autolink']) for (const [url, label] of Object.entries(copy.resources)) {
    const body = {root: {children: [{type: 'paragraph', children: [{type, fields: {url, linkType: 'custom'}, children: [text(url)]}]}]}}
    const before = JSON.stringify(body)
    const projected = prepareLessonResources(body, labels)
    assert.equal(projected.root.children[0].resources[0].title, label)
    assert.equal(projected.root.children[0].resources[0].href, url)
    assert.equal(JSON.stringify(body), before)
    assert.notEqual(prepareLessonResources(body).root.children[0].resources[0].title, label)
  }
  assert.equal(labels['https://digitalcommons.wku.edu/ijes/vol15/iss4/4/'], undefined)
  assert.equal(chronicResourceLabels('unrelated'), undefined)
})
test('referral is only on final selected lesson and requires the dedicated available waitlist', t => {
  staging(t)
  for (let n = 1; n <= 10; n++) assert.equal(chronicReferralVisible(slug, n, 10, true), n === 10)
  assert.equal(chronicReferralVisible(slug, 10, 10, false), false)
  assert.equal(chronicReferralVisible('another-course', 10, 10, true), false)
})
test('water accepts only normalized name and required email, rejects forged phone/profile and malformed fields', t => {
  staging(t)
  const raw = {fullName: '  QA   Learner ', email: ' QA@EXAMPLE.INVALID '}
  const input = parseCourseSubmission(water, raw)
  assert.equal(input.fullName, 'QA Learner'); assert.equal(input.email, 'qa@example.invalid'); assert.equal(input.phone, null)
  for (const invalid of [{...raw, email: ''}, {...raw, email: 'bad'}, {...raw, fullName: ' '}, {...raw, phone: ''}, {...raw, phone: '0501234567'}, {...raw, profile: 'other'}, {...raw, courseId: 7}]) assert.throws(() => parseCourseSubmission(water, invalid))
  assert.throws(() => validateCourseSubmission(water, {...input, phone: '+972501234567'}))
  assert.ok(parseCourseSubmission('another-course', {fullName: 'QA', phone: '0501234567'}).phone)
  assert.equal(waterWaitlistProfile('another-course'), undefined)
})
function formHTML(profile) {
  const require = createRequire(import.meta.url)
  const src = readFileSync(new URL('../app/(landing)/courses/[slug]/waitlist/waitlist-form.tsx', import.meta.url), 'utf8')
  const js = ts.transpileModule(src, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText
  const mod = {exports: {}}
  new Function('require', 'module', 'exports', js)(name => name.includes('/waitlist/masa-copy') ? require('../waitlist/masa-copy.ts') : name.includes('/waitlist/masa-share') ? require('../waitlist/masa-share.ts') : /\/waitlist\/copy(?:\.ts)?$/.test(name) ? require('../waitlist/copy.ts') : name.includes('site/emphasis') ? require('../site/emphasis.tsx') : require(name), mod, mod.exports)
  return renderToStaticMarkup(require('react').createElement(mod.exports.WaitlistForm, {slug: water, confirmation: copy['waitlist.confirmation'], profile}))
}
test('rendered scoped form has two visible personal inputs, required email and price adjacent to submit; other forms unchanged', t => {
  staging(t)
  const html = formHTML(waterWaitlistProfile(water))
  assert.match(html, /name="fullName"/); assert.match(html, /type="email" required=""[^>]*name="email"/)
  assert.doesNotMatch(html, /name="phone"|id="waitlist-hint"/)
  assert.ok(html.includes(`</button><bdi>${copy['waitlist.price']}</bdi></div>`))
  const other = formHTML(undefined)
  assert.match(other, /name="phone"/); assert.match(other, /id="waitlist-hint"/)
  assert.ok(!other.includes(copy['waitlist.price']))
})
test('incomplete production origin configuration denies waitlist before DB access', async t => {
  staging(t); process.env.APP_ENV = 'production'
  // Missing NEXT_PUBLIC_SERVER_URL keeps the production rollout closed.
  Object.assign(process.env, {SERVER_URL: 'https://gameofcreation.tech', WAITLIST_ORIGIN: 'https://gameofcreation.tech', RENDER: 'true', WAITLIST_TRUST_RENDER_PROXY: 'true'})
  assert.equal(waitlistCourseAllowed(water), false); assert.equal(waitlistCourseAllowed('another-course'), true)
  const pool = {query: () => assert.fail('denied before DB access')}
  assert.equal(await publicCourse(pool, water), null)
  await assert.rejects(submit(pool, water, {fullName: 'QA', email: 'qa@example.invalid', phone: null}), /course_unavailable/)
  assert.equal(chronicLessonTitle('Original | התייבשות כרונית #1', slug), 'Original | התייבשות כרונית #1')
  assert.equal(chronicResourceLabels(slug), undefined)
  assert.equal(chronicReferralVisible(slug, 10, 10, true), false)
  assert.equal(waterWaitlistProfile(water), undefined)
})
