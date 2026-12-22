import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {prepareCourseEmailPreviews, previewOrigin} from '../emails/dry-run.ts'
import {emailEndpoints} from '../emails/endpoints.ts'
import {masaCourseSlug, masaCycle2Emails} from '../emails/masa-cycle2.ts'

const origin = 'https://gameofcreation.tech'
const masa = {origin, courseId: 1, courseTitle: 'מסע בנשימה', courseSlug: masaCourseSlug}
const seedByKey = Object.fromEntries(masaCycle2Emails.map(email => [email.key, email]))

test('course email dry-run renders all masa emails with real links and sender while sending is off', () => {
  for (const env of [{}, {EMAIL_SENDING_ENABLED: 'false'}, {EMAIL_SENDING_ENABLED: 'false', EMAIL_PROVIDER: 'brevo'}]) {
    const result = prepareCourseEmailPreviews(masa, env)
    assert.equal(result.status, 200)
    assert.equal(result.source, 'seed')
    assert.equal(result.origin, origin)
    assert.equal(result.courseId, 1)
    assert.equal(result.courseTitle, 'מסע בנשימה')
    assert.deepEqual(result.from, {name: 'מסע בנשימה', email: 'masa@gameofcreation.tech'})
    assert.equal(result.replyTo, 'the.digital.reality.space@gmail.com')
    assert.deepEqual(result.previews.map(preview => preview.key), masaCycle2Emails.map(email => email.key))
    for (const key of ['welcome', 'opening-survey', ...Array.from({length: 7}, (_, n) => `day-${n + 1}`),
      ...Array.from({length: 7}, (_, n) => `reminder-${n + 1}`), 'closing-survey']) {
      assert.ok(result.previews.some(preview => preview.key === key), key)
    }
    for (const preview of result.previews) {
      const seed = seedByKey[preview.key]
      assert.equal(preview.subject, seed.subject)
      assert.doesNotMatch(preview.subject, /^\[ניסיון\] /)
      assert.equal(preview.title, seed.title)
      assert.equal(preview.trigger, seed.trigger)
      assert.equal(preview.sendAt, seed.sendAt?.toISOString() ?? null)
      assert.equal(preview.origin, origin)
      assert.deepEqual(preview.from, result.from)
      assert.equal(preview.replyTo, result.replyTo)
      assert.equal(preview.unsubscribeUrl, `${origin}/emails/unsubscribe`)
      assert.doesNotMatch(preview.unsubscribeUrl, /[?]|t=/, 'the preview link is unsigned')
      assert.match(preview.html, /<html lang="he" dir="rtl">/)
      assert.match(preview.html, /מסע בנשימה/)
      assert.match(preview.html, new RegExp(`${origin}/emails/unsubscribe`))
      assert.match(preview.text, /להפסקת המיילים מהקורס: https:\/\/gameofcreation\.tech\/emails\/unsubscribe/)
      if (seed.body.includes('{{firstName}}')) {
        assert.match(preview.text, /נועה/)
        assert.match(preview.html, /נועה/)
      }
    }
    assert.equal(result.previews.find(preview => preview.key === 'welcome').ctaUrl, `${origin}/learn/1`)
    assert.equal(result.previews.find(preview => preview.key === 'day-1').ctaUrl, `${origin}/learn/1`)
    assert.equal(result.previews.find(preview => preview.key === 'opening-survey').ctaUrl, `${origin}/learn/1/survey`)
    assert.equal(result.previews.find(preview => preview.key === 'closing-survey').ctaUrl, `${origin}/learn/1/survey`)
    assert.match(result.previews.find(preview => preview.key === 'opening-survey').html, /learn\/1\/survey/)
  }
})

test('dry-run never reaches a provider, even with sending enabled and Brevo configured', async () => {
  const source = readFileSync(new URL('../emails/dry-run.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /brevoProvider|emailProvider|testSendProvider|provider\.send|api\.brevo\.com/)
  assert.doesNotMatch(source, /\bfetch\s*\(/)
  assert.doesNotMatch(source, /^import .*(provider|database|pool|test-send|worker|email_sends)/m)
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (...args) => {
    calls.push(args)
    throw new Error('a preview must never fetch')
  }
  try {
    const result = prepareCourseEmailPreviews(masa, {
      EMAIL_SENDING_ENABLED: 'true', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'synthetic-key',
      SERVER_URL: 'https://staging.invalid', EMAIL_LINK_SECRET: 'synthetic-link-secret-0123456789abcdef',
    })
    assert.equal(result.status, 200)
    assert.equal(result.previews.length, masaCycle2Emails.length)
    assert.deepEqual(calls, [])
    assert.equal(result.origin, origin, 'an explicit origin wins over the staging server URL')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('draft CMS templates are preferred, keep their copy and stay in send order', () => {
  const draft = {key: 'opening-survey', title: 'טיוטה', trigger: 'scheduled', sendAt: '2026-12-07T10:00:00Z',
    subject: 'נושא טיוטה {{firstName}}', body: 'גוף {{firstName}} ב{{courseTitle}}',
    ctaLabel: 'לשאלון', ctaUrl: '{{courseUrl}}/survey', status: 'draft'}
  const closing = {key: 'closing-survey', title: 'סיום', trigger: 'scheduled', sendAt: '2026-12-14T10:00:00Z',
    subject: 'סיום', body: 'תודה', status: 'approved'}
  const result = prepareCourseEmailPreviews({...masa, courseId: 7, courseTitle: 'קורס אחר', templates: [closing, draft]}, {})
  assert.equal(result.status, 200)
  assert.equal(result.source, 'cms')
  assert.deepEqual(result.previews.map(preview => preview.key), ['opening-survey', 'closing-survey'])
  assert.equal(result.previews[0].subject, 'נושא טיוטה נועה')
  assert.match(result.previews[0].text, /גוף נועה בקורס אחר/)
  assert.equal(result.previews[0].ctaUrl, 'https://gameofcreation.tech/learn/7/survey')
  assert.equal(result.previews[1].ctaUrl, null)
  assert.equal(result.previews[1].sendAt, '2026-12-14T10:00:00.000Z')
})

test('missing or invalid origins render nothing, and env origins are normalized', () => {
  const input = {courseId: 1, courseTitle: 'מסע בנשימה'}
  for (const [explicit, env] of [
    [null, {}], ['', {}], ['ftp://gameofcreation.tech', {}], ['https://gameofcreation.tech/learn', {}],
    [undefined, {SERVER_URL: 'ftp://gameofcreation.tech'}], [undefined, {NEXT_PUBLIC_SERVER_URL: 'https://gameofcreation.tech/learn'}],
  ]) {
    const result = prepareCourseEmailPreviews({...input, origin: explicit}, env)
    assert.equal(result.status, 503)
    assert.match(result.message, /כתובת הפורטל/)
    assert.deepEqual(result.previews, [])
  }
  assert.equal(previewOrigin('https://gameofcreation.tech/', {}), origin)
  assert.equal(previewOrigin(null, {SERVER_URL: 'https://gameofcreation.tech/'}), origin)
  assert.equal(previewOrigin(null, {NEXT_PUBLIC_SERVER_URL: 'http://localhost:8866'}), 'http://localhost:8866')
  assert.equal(previewOrigin('https://x.invalid/a?b=1', {}), null)
  assert.equal(previewOrigin(null, {}), null)
  const badCourse = prepareCourseEmailPreviews({...masa, courseId: 0}, {})
  assert.equal(badCourse.status, 400)
  assert.deepEqual(badCourse.previews, [])
})

const handler = emailEndpoints.find(endpoint => endpoint.path === '/email-course-preview' && endpoint.method === 'get').handler

function request({user = {id: '9', role: 'admin', email: 'admin@example.invalid', disabled: false}, query = '', course = null, docs = [], origin: headerOrigin = 'https://admin.test.invalid'} = {}) {
  const reads = []
  const headers = new Headers()
  if (headerOrigin !== null) headers.set('origin', headerOrigin)
  const payload = {
    config: {serverURL: 'https://admin.test.invalid'},
    async findByID({collection, id}) {
      reads.push(['findByID', collection, id])
      return course?.id === id ? course : null
    },
    async find({collection, where}) {
      reads.push(['find', collection, JSON.stringify(where)])
      if (collection === 'courses') return {docs: course ? [course] : []}
      return {docs}
    },
    async create() { assert.fail('a preview must not create rows') },
    async update() { assert.fail('a preview must not update rows') },
    async delete() { assert.fail('a preview must not delete rows') },
    db: {pool: {async query() { assert.fail('a preview must not write to the database') }}},
  }
  return {reads, req: {
    user, method: 'GET', url: `https://admin.test.invalid/admin/api/email-course-preview${query}`,
    headers, payload,
  }}
}

test('preview endpoint rejects non-admins and cross-origin requests before any read', async () => {
  for (const user of [null, {role: 'learner', id: '2', disabled: false}, {role: 'admin', id: '9', disabled: true}]) {
    const {req, reads} = request({user})
    const error = await handler(req).then(() => null, cause => cause)
    assert.equal(error?.status, 403)
    assert.deepEqual(reads, [])
  }
  const {req: crossOriginReq, reads: crossOriginReads} = request({origin: 'https://evil.invalid'})
  const crossOrigin = await handler(crossOriginReq).then(() => null, cause => cause)
  assert.equal(crossOrigin?.status, 403)
  assert.deepEqual(crossOriginReads, [])
})

test('preview endpoint lets an admin through without an Origin header, as same-origin GET fetch does', async () => {
  const {req, reads} = request({origin: null, query: `?course=${masaCourseSlug}&origin=${encodeURIComponent(origin)}`})
  const response = await handler(req)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.source, 'seed')
  assert.equal(body.previews.length, masaCycle2Emails.length)
  assert.ok(reads.some(([, collection]) => collection === 'courses'), 'the course was looked up')
})

test('preview endpoint gives admins CMS previews and seed previews without writes or network mail', async () => {
  const course = {id: 1, title: 'מסע בנשימה', slug: masaCourseSlug}
  const drafts = [{key: 'welcome', title: 'ברוכים הבאים', trigger: 'enrollment', sendAt: null,
    subject: 'שלום {{firstName}}', body: 'היי {{firstName}}', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}', status: 'draft'}]
  const query = `?courseId=1&origin=${encodeURIComponent(origin)}`
  const withCms = request({course, docs: drafts, query})
  const cmsResponse = await handler(withCms.req)
  assert.equal(cmsResponse.status, 200)
  const cms = await cmsResponse.json()
  assert.equal(cms.source, 'cms')
  assert.equal(cms.origin, origin)
  assert.equal(cms.previews.length, 1)
  assert.equal(cms.previews[0].subject, 'שלום נועה')
  assert.equal(cms.previews[0].ctaUrl, `${origin}/learn/1`)
  assert.ok(withCms.reads.some(([, collection]) => collection === 'course-emails'), 'drafts were read')

  const seeded = request({course: null, query: `?course=${masaCourseSlug}&origin=${encodeURIComponent(origin)}`})
  const seedResponse = await handler(seeded.req)
  assert.equal(seedResponse.status, 200)
  const seededBody = await seedResponse.json()
  assert.equal(seededBody.source, 'seed')
  assert.equal(seededBody.previews.length, masaCycle2Emails.length)
  assert.equal(seededBody.previews.find(preview => preview.key === 'opening-survey').ctaUrl, `${origin}/learn/1/survey`)
  assert.equal(seededBody.previews[0].replyTo, 'the.digital.reality.space@gmail.com')

  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (...args) => { calls.push(args); throw new Error('a preview must never fetch') }
  const previous = {enabled: process.env.EMAIL_SENDING_ENABLED, provider: process.env.EMAIL_PROVIDER, key: process.env.BREVO_API_KEY}
  try {
    process.env.EMAIL_SENDING_ENABLED = 'true'
    process.env.EMAIL_PROVIDER = 'brevo'
    process.env.BREVO_API_KEY = 'synthetic-key'
    const enabled = request({course: null, query: `?course=${masaCourseSlug}&origin=${encodeURIComponent(origin)}`})
    const response = await handler(enabled.req)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).previews.length, masaCycle2Emails.length)
    assert.deepEqual(calls, [], 'Brevo flags must not cause a provider call')
  } finally {
    for (const [name, value] of Object.entries({EMAIL_SENDING_ENABLED: previous.enabled,
      EMAIL_PROVIDER: previous.provider, BREVO_API_KEY: previous.key})) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    globalThis.fetch = originalFetch
  }
})

test('the admin preview view is registered and hidden from non-admins', () => {
  const component = readFileSync(new URL('../app/(payload)/admin/_components/course-email-preview.tsx', import.meta.url), 'utf8')
  assert.match(component, /user\?\.role === 'admin' && !user\.disabled/)
  assert.match(component, /if \(!admin\) return null/)
  assert.match(component, /sandbox="" srcDoc=\{preview\.html\}/)
  const config = readFileSync(new URL('../payload.config.ts', import.meta.url), 'utf8')
  assert.match(config, /emailPreview: \{path: '\/email-preview'/)
  assert.match(config, /course-email-preview#CourseEmailPreviewView/)
  assert.match(config, /course-email-preview#CourseEmailPreviewLink/)
})

test('the committed import map exports both new preview components', () => {
  const source = readFileSync(new URL('../app/(payload)/admin/importMap.js', import.meta.url), 'utf8')
  const lines = source.split('\n')
  for (const name of ['CourseEmailPreviewLink', 'CourseEmailPreviewView']) {
    const key = `"./app/(payload)/admin/_components/course-email-preview#${name}":`
    const entry = lines.find(line => line.includes(key))
    assert.ok(entry, `${name} must be registered in the committed import map`)
    const localName = entry.match(/:\s*([A-Za-z0-9_$]+),?\s*$/)?.[1]
    assert.ok(localName, `${name} must map to an imported component`)
    const imported = source.match(new RegExp(`import \\{ ${name} as ([A-Za-z0-9_$]+) \\} from `))
    assert.equal(imported?.[1], localName, `${name} must be imported with the mapped name`)
    const component = readFileSync(new URL('../app/(payload)/admin/_components/course-email-preview.tsx', import.meta.url), 'utf8')
    assert.match(component, new RegExp(`export function ${name}\\(`))
  }
})

test('masa keeps its seed fallback, but an explicitly named other course does not get masa copy', async () => {
  const masaCourse = {id: 3, title: 'מסע בנשימה', slug: masaCourseSlug}
  const found = request({course: masaCourse, query: `?courseId=3&origin=${encodeURIComponent(origin)}`})
  const response = await handler(found.req)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.source, 'seed')
  assert.equal(body.courseId, 3)
  assert.equal(body.previews.length, masaCycle2Emails.length)

  const unknown = request({query: `?course=other-course&courseTitle=%D7%A7%D7%95%D7%A8%D7%A1%20%D7%90%D7%97%D7%A8&origin=${encodeURIComponent(origin)}`})
  const missing = await handler(unknown.req)
  assert.equal(missing.status, 404)
  const missingBody = await missing.json()
  assert.deepEqual(missingBody.previews, [])
  assert.ok(!JSON.stringify(missingBody).includes(masaCycle2Emails[0].subject))
})

test('a found course without templates and without a slug never falls back to masa copy', async () => {
  const course = {id: 5, title: 'קורס אחר', slug: null}
  const {req, reads} = request({course, query: `?courseId=5&origin=${encodeURIComponent(origin)}`})
  const response = await handler(req)
  assert.equal(response.status, 404)
  const body = await response.json()
  assert.equal(body.status, 404)
  assert.deepEqual(body.previews, [])
  const text = JSON.stringify(body)
  for (const seed of masaCycle2Emails) {
    assert.ok(!text.includes(seed.subject), `must not expose masa subject: ${seed.key}`)
  }
  assert.ok(!text.includes('קורס אחר'), 'must not invent links or copy under the other course title')
  assert.ok(!text.includes(`${origin}/learn/5`))
  assert.ok(reads.some(([, collection]) => collection === 'course-emails'), 'templates were checked')
})

test('a missing course id with a caller-supplied title does not inherit masa seed copy', async () => {
  const title = encodeURIComponent('קורס אחר')
  const {req, reads} = request({query: `?courseId=5&courseTitle=${title}&origin=${encodeURIComponent(origin)}`})
  const response = await handler(req)
  assert.equal(response.status, 404)
  const body = await response.json()
  assert.equal(body.status, 404)
  assert.deepEqual(body.previews, [])
  const text = JSON.stringify(body)
  for (const seed of masaCycle2Emails) {
    assert.ok(!text.includes(seed.subject), `must not expose masa subject: ${seed.key}`)
  }
  assert.ok(!text.includes(`${origin}/learn/5`), 'must not invent links for the unknown course')
  assert.ok(!text.includes(`${origin}/learn/5/survey`))
  assert.ok(reads.some(([, collection, id]) => collection === 'courses' && id === 5), 'the id was looked up')
  assert.ok(!reads.some(([, collection]) => collection === 'course-emails'), 'a missing course has no templates')
})

test('preview endpoint returns 503 with no previews when the origin is invalid', async () => {
  const {req} = request({query: `?course=${masaCourseSlug}&origin=ftp%3A%2F%2Fgameofcreation.tech`})
  const response = await handler(req)
  assert.equal(response.status, 503)
  const body = await response.json()
  assert.deepEqual(body.previews, [])
  assert.match(body.message, /portal URL/)
})
test('requiresLesson gate: day-N held when unlinked', () => {
  const templates = [
    {key: 'day-1', title: 'Day 1', trigger: 'scheduled', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [] // no lessons = unlinked
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const day1 = result.previews.find(p => p.key === 'day-1')
  assert.equal(day1.delivery, 'held')
  assert.equal(day1.heldReason, 'linked lesson not found')
})

test('requiresLesson gate: day-N held when lesson is draft', () => {
  const templates = [
    {key: 'day-1', title: 'Day 1', trigger: 'scheduled', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [{id: 999, course: 1, state: 'draft', publishAt: null}]
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const day1 = result.previews.find(p => p.key === 'day-1')
  assert.equal(day1.delivery, 'held')
  assert.equal(day1.heldReason, 'lesson is not published')
})

test('requiresLesson gate: day-N held when lesson has future publish_at', () => {
  const templates = [
    {key: 'day-1', title: 'Day 1', trigger: 'scheduled', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [{id: 999, course: 1, state: 'published', publishAt: '2099-12-01T00:00:00Z'}]
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const day1 = result.previews.find(p => p.key === 'day-1')
  assert.equal(day1.delivery, 'held')
  assert.equal(day1.heldReason, 'lesson not yet released (future publish date)')
})

test('requiresLesson gate: day-N ready when same-course lesson is published and released', () => {
  const templates = [
    {key: 'day-1', title: 'Day 1', trigger: 'scheduled', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [{id: 999, course: 1, state: 'published', publishAt: null}]
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const day1 = result.previews.find(p => p.key === 'day-1')
  assert.equal(day1.delivery, 'ready')
  assert.equal(day1.heldReason, null)
})

test('requiresLesson gate: non-day-N template with requiresLesson held when lesson missing', () => {
  const templates = [
    {key: 'welcome', title: 'Welcome', trigger: 'enrollment', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [] // no lessons
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const welcome = result.previews.find(p => p.key === 'welcome')
  assert.equal(welcome.delivery, 'held')
  assert.equal(welcome.heldReason, 'linked lesson not found')
})

test('requiresLesson gate: non-day-N template with requiresLesson ready when same-course lesson released', () => {
  const templates = [
    {key: 'welcome', title: 'Welcome', trigger: 'enrollment', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [{id: 999, course: 1, state: 'published', publishAt: null}]
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const welcome = result.previews.find(p => p.key === 'welcome')
  assert.equal(welcome.delivery, 'ready')
  assert.equal(welcome.heldReason, null)
})

test('requiresLesson gate: day-N held when lesson belongs to other course', () => {
  const templates = [
    {key: 'day-1', title: 'Day 1', trigger: 'scheduled', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved', requiresLesson: 999},
  ]
  const lessons = [{id: 999, course: 99, state: 'published', publishAt: null}] // different course
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const day1 = result.previews.find(p => p.key === 'day-1')
  assert.equal(day1.delivery, 'held')
  assert.equal(day1.heldReason, 'lesson does not belong to this course')
})

test('welcome without requiresLesson still ready', () => {
  const templates = [
    {key: 'welcome', title: 'Welcome', trigger: 'enrollment', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved'},
  ]
  const lessons = []
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const welcome = result.previews.find(p => p.key === 'welcome')
  assert.equal(welcome.delivery, 'ready')
  assert.equal(welcome.heldReason, null)
})

const closingTemplate = {key: 'closing-survey', title: 'סיום', trigger: 'scheduled', subject: 'סיום', body: 'תודה',
  ctaLabel: 'לשאלון', ctaUrl: '{{courseUrl}}/survey', status: 'approved'}
const closingInput = {origin: 'https://gameofcreation.tech', courseId: 1, courseTitle: 'מסע בנשימה', templates: [closingTemplate]}

test('closing-survey preview is held until the course closing survey is explicitly active', () => {
  for (const surveyClosingEnabled of [false, null, undefined]) {
    const result = prepareCourseEmailPreviews({...closingInput, surveyClosingEnabled}, {})
    assert.equal(result.status, 200)
    const closing = result.previews.find(p => p.key === 'closing-survey')
    assert.equal(closing.delivery, 'held', String(surveyClosingEnabled))
    assert.equal(closing.heldReason, 'שאלון הסיום אינו פעיל; המייל מוחזק עד להפעלתו.')
  }
  const enabled = prepareCourseEmailPreviews({...closingInput, surveyClosingEnabled: true}, {})
  const closing = enabled.previews.find(p => p.key === 'closing-survey')
  assert.equal(closing.delivery, 'ready')
  assert.equal(closing.heldReason, null)
})

test('closing-survey keeps the existing lesson hold when the toggle is active', () => {
  const result = prepareCourseEmailPreviews({...closingInput, surveyClosingEnabled: true,
    templates: [{...closingTemplate, requiresLesson: 999}], lessons: []}, {})
  const closing = result.previews.find(p => p.key === 'closing-survey')
  assert.equal(closing.delivery, 'held')
  assert.equal(closing.heldReason, 'linked lesson not found')
})

test('seed previews fail closed for the closing survey when no course toggle is known', () => {
  const result = prepareCourseEmailPreviews(masa, {})
  assert.equal(result.previews.find(p => p.key === 'closing-survey').delivery, 'held')
  assert.equal(result.previews.find(p => p.key === 'closing-survey').heldReason, 'שאלון הסיום אינו פעיל; המייל מוחזק עד להפעלתו.')
  assert.equal(result.previews.find(p => p.key === 'welcome').delivery, 'ready')
  assert.equal(result.previews.find(p => p.key === 'opening-survey').delivery, 'ready')
})

test('preview endpoint passes the actual closing-survey toggle from id and slug lookups', async () => {
  const course = {id: 1, title: 'מסע בנשימה', slug: masaCourseSlug, surveyClosingEnabled: true}
  const drafts = [closingTemplate]
  const query = `origin=${encodeURIComponent(origin)}`
  const byId = request({course, docs: drafts, query: `?courseId=1&${query}`})
  const idBody = await (await handler(byId.req)).json()
  assert.equal(idBody.previews[0].delivery, 'ready')
  const bySlug = request({course, docs: drafts, query: `?course=${masaCourseSlug}&${query}`})
  const slugBody = await (await handler(bySlug.req)).json()
  assert.equal(slugBody.previews[0].delivery, 'ready')
  const disabled = request({course: {...course, surveyClosingEnabled: false}, docs: drafts, query: `?courseId=1&${query}`})
  const disabledBody = await (await handler(disabled.req)).json()
  assert.equal(disabledBody.previews[0].delivery, 'held')
  assert.equal(disabledBody.previews[0].heldReason, 'The closing survey is disabled; the email is held until it is enabled.')
})

test('requiresLesson gate: day-N held when unlinked (no requiresLesson)', () => {
  const templates = [
    {key: 'day-1', title: 'Day 1', trigger: 'scheduled', subject: 'Subject', body: 'Body', ctaLabel: null, ctaUrl: null, status: 'approved'},
  ]
  const lessons = [] // no lessons = unlinked
  const result = prepareCourseEmailPreviews({
    origin: 'https://gameofcreation.tech',
    courseId: 1,
    courseTitle: 'מסע בנשימה',
    templates,
    lessons,
  }, {})
  assert.equal(result.status, 200)
  const day1 = result.previews.find(p => p.key === 'day-1')
  assert.equal(day1.delivery, 'held')
  assert.equal(day1.heldReason, 'recording not published yet')
})
