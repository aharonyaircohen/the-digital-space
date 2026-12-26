import {legacyOfferingFixture} from './legacy-offering-fixture.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import {homeSeed, waterSeed, catalogSeed, menuSeeds, systemSeeds} from '../site/seed.ts'
import {buildSystemsPage} from '../site/systems.ts'
import {buildSiteHome} from '../site/home.ts'
import {homeDigitalSpaceCopy} from '../site/home-digital-space-copy.ts'
import {homeCopy, aboutCopy} from '../site/home-about-copy.ts'
import { minimalPDF } from './fixture-pdf.mjs'
import { runThemeSitewideHttpSmoke } from './theme-sitewide-smoke.mjs'

const root = process.env.PROOF_BASE_URL || 'http://127.0.0.1:8866'
const suffix = randomBytes(4).toString('hex')
const passwords = () => randomBytes(18).toString('base64url') + '-Q8z'
const adminEmail = 'admin@proof.invalid'
const adminPassword = process.env.PROOF_ADMIN_PASSWORD
assert(adminPassword && adminPassword.length >= 16, 'PROOF_ADMIN_PASSWORD is required')
const learnerEmail = 'learner-' + suffix + '@proof.invalid'
const learnerPassword = passwords()

async function query(path, {method = 'GET', json, token, form} = {}) {
  const headers = new Headers()
  // Synchronous migration proofs outlive Next's idle keep-alive timeout. Each
  // fixture request uses a fresh socket so the next POST cannot reuse a closed one.
  headers.set('connection', 'close')
  if (json !== undefined) headers.set('content-type', 'application/json')
  if (token) headers.set('authorization', 'JWT ' + token)
  return fetch(root + path, { method, headers, body: form || (json === undefined ? undefined : JSON.stringify(json)) })
}

async function read(path, opts, expected) {
  const response = await query(path, opts)
  const body = await response.json()
  assert.equal(response.status, expected, path + ': ' + (body.errors ? JSON.stringify(body.errors) : response.status))
  return body
}

let admin
const login = await query('/api/users/login', {method: 'POST', json: {email: adminEmail, password: adminPassword}})
if (login.ok) admin = (await login.json()).token
else {
  let html = await query('/admin')
  assert.equal(html.status, 200, 'admin bootstrap opens')
  assert.match(await html.text(), /create.first.user|יצירת משתמש ראשון/i)
  admin = (await read('/api/users/first-register', {
    method: 'POST', json: {email: adminEmail, password: adminPassword},
  }, 200)).token
}
assert(admin, 'real built-in first user admin had JWT')
const adminPage = await fetch(root + '/admin', {headers: {cookie: 'payload-token=' + admin}})
assert.equal(adminPage.status, 200, 'real Payload admin dashboard returned 200')
const adminHtml = await adminPage.text()
assert.match(adminHtml, /<html\b(?=[^>]*\blang="en")(?=[^>]*\bdir="ltr")[^>]*>/i, 'admin html lang="en" dir="LTR"')
assert.match(adminHtml, /Dashboard/, 'English admin dashboard')
const make = (path, json, token = admin) => read(path, {method: 'POST', json, token}, 201)
// Exercise the migration on empty owned CMS tables before populating content.
execFileSync('npm', ['exec', '--', 'payload', 'run', 'tests/site-foundation-db.ts'], {stdio: 'inherit', timeout: 45000})
for (const data of [buildSiteHome(homeSeed, catalogSeed), homeSeed, waterSeed, catalogSeed, buildSystemsPage(homeSeed, catalogSeed, systemSeeds[0].title)]) await make('/api/site-pages', data)
for (const data of menuSeeds) await make('/api/site-menus', data)
for (const data of systemSeeds) await make('/api/site-systems', data)
// Existing CMS records may still contain internal README prose. Exercise the real
// public route with that stored body, then restore this runner's owned fixture.
const demoRecord = (await read('/api/site-systems?where[slug][equals]=manual-ro-vortex', {token:admin}, 200)).docs[0]
assert.ok(demoRecord)
await read('/api/site-systems/' + demoRecord.id, {method:'PATCH', token:admin, json:{article:'# Old manual\n\nBuilding-yama-v1.0. קובצי המקור נשמרים מקומית.'}}, 200)
const staleDemoResponse = await fetch(root + '/systems/manual-ro-vortex')
assert.equal(staleDemoResponse.status,200)
const staleDemoHTML = await staleDemoResponse.text()
assert.ok(staleDemoHTML.includes('העשרה במימן'))
assert.doesNotMatch(staleDemoHTML,/Building-yama|קובצי המקור|נשמרים מקומית/)
await read('/api/site-systems/' + demoRecord.id, {method:'PATCH', token:admin, json:{article:systemSeeds.find(system=>system.slug==='manual-ro-vortex').article}}, 200)

const learnerUser = (await make('/api/users', {email: learnerEmail, name: 'Smoke learner', password: learnerPassword, role: 'learner'})).doc
const learner = (await read('/api/users/login', {method: 'POST',
  json: {email: learnerEmail, password: learnerPassword}}, 200)).token
const course = (await make('/api/courses', {title: 'בדיקה ' + suffix, state: 'draft'})).doc
const publish = (id, expected = 200) => read('/api/courses/' + id, {
  method: 'PATCH', token: admin, json: {state: 'published'}
}, expected)
const emptyPublish = await publish(course.id, 400)
assert.match(JSON.stringify(emptyPublish.errors), /at least one published lesson with valid content/)
assert.equal((await read('/api/courses/' + course.id, {token: admin}, 200)).state, 'draft')
await make('/api/enrollments', {course: course.id, user: learnerUser.id})
assert([401, 403, 404].includes((await query('/api/courses/' + course.id, {token: learner})).status))
await read('/api/courses', {method: 'POST', token: admin,
  json: {title: 'Direct published ' + suffix, state: 'published'}}, 400)

const draft = (await make('/api/courses', {title: 'טיוטה ' + suffix})).doc
const pdf = minimalPDF()
const form = new FormData()
form.set('_payload', JSON.stringify({course: course.id}))
form.set('file', pdf, 'lesson-' + suffix + '.pdf')
const mediaResp = await query('/api/media', {method: 'POST', form, token: admin})
const mediaBody = await mediaResp.json()
assert.equal(mediaResp.status, 201, JSON.stringify(mediaBody.errors))
const media = mediaBody.doc
const body = { root: { children: [{ type: 'paragraph', version: 1, children: [
  { type: 'text', text: 'שלום', detail: 0, format: 0, mode: 'normal', style: '', version: 1 },
], direction: null, format: '', indent: 0 }], direction: null, format: '', indent: 0, type: 'root', version: 1 } }
// Deliberately create lessons in a different order than learners should see.
const lesson = (await make('/api/lessons', {title: 'סיכום', course: course.id, position: 30, body, attachment: media.id})).doc
const opener = (await make('/api/lessons', {title: 'פתיחה', course: course.id, position: 10, body})).doc
const exercise = (await make('/api/lessons', {title: 'תרגול', course: course.id, position: 20, body})).doc
const defaultLesson = (await make('/api/lessons', {title: 'שיעור טיוטה', course: draft.id, body})).doc
assert.equal(defaultLesson.position, 100)
await read('/api/lessons', {method: 'POST', token: admin,
  json: {title: 'Invalid position', course: course.id, position: 10.5, body}}, 400)

const denied = async (path, opts = {}) =>
  assert([401, 403, 404].includes((await query(path, opts)).status), 'expected denied ' + path)
const mediaURL = new URL(media.url, root)
assert.equal(mediaURL.origin, new URL(root).origin)
const mediaDownloadPath = mediaURL.pathname
await denied('/api/courses/' + course.id)
await denied('/api/lessons/' + lesson.id, {token: learner})
await denied(mediaDownloadPath)
await denied(mediaDownloadPath, {token: learner})
await denied('/api/courses', {method: 'POST', token: learner, json: {title: 'Rejected'}})
await denied('/api/users/' + learnerUser.id, {method: 'PATCH', token: learner, json: {role: 'admin'}})
assert.equal((await publish(course.id)).doc.state, 'published')
await make('/api/enrollments', {course: draft.id, user: learnerUser.id})
await denied('/api/courses/' + draft.id, {token: learner})
const {docs} = await read('/api/courses', {token: learner}, 200)
assert.deepEqual(docs.map(doc => doc.id), [course.id])
assert.equal((await read('/api/lessons/' + lesson.id, {token: learner}, 200)).id, lesson.id)
const {docs: chapterLessons} = await read('/api/lessons', {token: learner}, 200)
assert.deepEqual(chapterLessons.map(doc => doc.id), [opener.id, exercise.id, lesson.id])
const downloaded = await query(mediaDownloadPath, {token: learner})
assert.equal(downloaded.status, 200)
assert.match(downloaded.headers.get('content-type') || '', /^application\/pdf/)
assert.match(downloaded.headers.get('cache-control') || '', /private, no-store/)
assert.ok(downloaded.headers.get('content-disposition')?.includes("filename*=UTF-8''" + encodeURIComponent(media.filename)))
assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), new Uint8Array(await pdf.arrayBuffer()))
if (process.env.R2_LOCAL_ENDPOINT) {
  const legacyPath = '/api/media/file/' + encodeURIComponent(media.filename)
  await denied(legacyPath)
  const range = await fetch(root + legacyPath, {
    headers: { authorization: 'JWT ' + learner, range: 'bytes=0-4' },
    redirect: 'manual',
  })
  assert.equal(range.status, 206)
  assert.equal(await range.text(), '%PDF-')
  const direct = await fetch(process.env.R2_LOCAL_ENDPOINT + '/' + process.env.R2_BUCKET + '/' + encodeURIComponent(media.filename))
  assert.equal(direct.status, 403)
  await direct.text()
}
console.log('PASS real Payload admin HTML, real JWTs, PostgreSQL writes; three ordered lessons and enrolled-only PDF; draft and unauthorized operations denied.')

const webhookPath = '/api/webhooks/enroll'
const webhookSecret = process.env.WEBHOOK_SECRET
if (!webhookSecret) {
  assert.equal((await query(webhookPath, {method:'POST', json:{}})).status, 404)
} else {
  const enrollment = {provider:'payment', externalEventId:'smoke:' + suffix,
    name:'Webhook proof', email:'webhook-' + suffix + '@proof.invalid', courseId:course.id}
  async function signed(data, {age = 0, wrongKey = false} = {}) {
    const body = JSON.stringify(data)
    const timestamp = String(Math.floor(Date.now() / 1000) - age)
    const digest = createHmac('sha256', wrongKey ? 'wrong' : webhookSecret).update(timestamp + '.').update(body).digest('hex')
    return fetch(root + webhookPath, {method:'POST', body, headers:{
      'Content-Type':'application/json', 'X-Webhook-Timestamp':timestamp, 'X-Webhook-Signature':'sha256=' + digest,
    }})
  }
  assert.equal((await signed(enrollment, {wrongKey:true})).status, 401)
  assert.equal((await signed(enrollment, {age:301})).status, 401)
  const before = await read('/api/webhook-inbox', {token:admin}, 200)
  assert.equal(before.totalDocs, 0)
  const initial = await signed(enrollment)
  assert.equal(initial.status, 200)
  assert.equal((await initial.json()).status, 'processed')
  const replay = await signed({...enrollment, name:'Must not update'})
  assert.equal(replay.status, 200)
  assert.equal((await replay.json()).status, 'duplicate')
  assert.equal((await signed({...enrollment, externalEventId:'missing:' + suffix, courseId:2147483647})).status, 422)
  const after = await read('/api/webhook-inbox', {token:admin}, 200)
  assert.deepEqual(after.docs.map(doc => doc.status).sort(), ['failed', 'processed'])
  await denied('/api/webhook-inbox', {token:learner})
  await denied('/api/domain-events', {token:learner})
  await denied('/api/webhook-inbox/' + after.docs[0].id, {method:'DELETE', token:admin})
  console.log('PASS enrollment webhook HTTP signature, replay, validation, idempotency and inbox access.')
}

const growAdmin = '/admin/api/grow-admin'
const growConnection = growAdmin + '?kind=course&id=' + course.id
await read(growConnection, {}, 403)
await read(growConnection, {token:learner}, 403)
assert.deepEqual(await read(growConnection, {token:admin}, 200), {connected:false})
const rotate = () => fetch(root + growAdmin, {
  method:'POST',headers:{'Content-Type':'application/json',authorization:'JWT ' + admin,origin:root},
  body:JSON.stringify({action:'rotate',id:course.id}),
})
const rotation = await rotate()
assert.equal(rotation.status,200)
const {url:growURL} = await rotation.json()
assert.match(new URL(growURL).pathname,/^\/api\/webhooks\/grow\/[a-f0-9]{64}$/)
const another = await (await rotate()).json()
assert.notEqual(another.url,growURL)
assert.deepEqual(await read(growConnection, {token:admin}, 200), {connected:true})
assert.equal((await read('/api/courses/' + course.id,{token:admin},200)).growWebhookTokenHash,undefined)
if (!process.env.BREVO_WEBHOOK_TOKEN) {
  const disabledBrevo = await query('/api/webhooks/brevo/' + 'b'.repeat(64), {method: 'POST'})
  assert.equal(disabledBrevo.status, 404)
  assert.deepEqual(await disabledBrevo.json(), {status: 'not_found'})
}
const growUnknown = await query('/api/webhooks/grow/' + 'a'.repeat(64), {method:'POST'})
assert.equal(growUnknown.status,404)
assert.deepEqual(await growUnknown.json(),{status:'not_found'})
const growFixture = {data:{transactionId:'grow-route-fixture',statusCode:'2',sum:'1',fullName:'Grow route fixture',
  payerEmail:'grow-route-fixture@example.invalid',transactionToken:'grow-private-fixture'}}
const prior = await query(new URL(growURL).pathname, {method:'POST',json:growFixture})
assert.equal(prior.status,404)
const currentPath = new URL(another.url).pathname
if (process.env.GROW_ENABLED === 'true') {
  const processed = await read(currentPath,{method:'POST',json:growFixture},200)
  assert.equal(processed.status,'needs_review','new courses require correlated intents even with authenticated callbacks')
  assert.equal((await read(currentPath,{method:'POST',json:growFixture},200)).status,'duplicate')
  await read('/api/payments',{token:learner},403)
} else {
  assert.equal((await query(currentPath,{method:'POST',json:growFixture})).status,404)
}


const landingPage = await query('/courses/masa-banishima')
assert.equal(landingPage.status, 200)
const landingHtml = await landingPage.text()
assert.match(landingHtml, /מסע בנשימה/)
assert.match(landingHtml, /המחזור השני/)
assert.doesNotMatch(landingHtml, /המחזור הראשון/)
assert.match(landingHtml, /520/)
assert.match(landingHtml, /המועד החדש יפורסם בקרוב/)
assert.doesNotMatch(landingHtml, /6\.12/)
assert.doesNotMatch(landingHtml, /7\.12/)
assert.match(landingHtml, /noindex/)
assert.match(landingHtml, /\/courses\/masa-banishima\/consent/)
assert.doesNotMatch(landingHtml, /googletagmanager|facebook\.net|pixel/i)
assert.equal((await query('/courses/not-a-real-course')).status, 404)

for (const [path, title] of [['/login', 'כניסה ללימוד'], ['/purchase/thanks', 'התשלום התקבל']]) {
  const page = await query(path)
  assert.equal(page.status, 200, path)
  const html = await page.text()
  assert.match(html, new RegExp(title))
  assert.match(html, /mailto:the\.digital\.reality\.space@gmail\.com/)
  assert.match(html, /חזרה לדף הקורס/)
  assert.doesNotMatch(html, /עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי/, 'general auth pages omit breathwork disclaimer')
}
const noticePage = await query('/login?notice=google_denied')
assert.equal(noticePage.status, 200)
const noticeHtml = await noticePage.text()
assert.match(noticeHtml, /לא מצאנו הרשמה לחשבון הזה/)
assert.match(noticeHtml, /אם נרשמת עם כתובת אחרת, התחבר עם חשבון ה-Google שלה/)
assert.match(noticeHtml, /עדיין לא מסתדר\? כתבו לנו ונעזור/)
assert.match(noticeHtml, /לא מצאנו הרשמה/, 'title')
assert.match(noticeHtml, /אם נרשמת עם כתובת אחרת/, 'body fallback - omits first sentence')
assert.match(noticeHtml, /עדיין לא מסתדר\? כתבו לנו ונעזור/, 'footer button text')
assert.doesNotMatch(noticeHtml, /ניסית להיכנס עם/, 'no invented address')

const favicon = await query('/favicon.ico')
assert.equal(favicon.status, 200)
const faviconBytes = new Uint8Array(await favicon.arrayBuffer())
assert.ok(faviconBytes.length > 0, 'favicon body is not empty')
assert.match(favicon.headers.get('content-type') || '', /image\/(x-icon|vnd\.microsoft\.icon|png)/)

// The portal home now serves public navigation instead of redirecting guests.
for (const [path, title] of [
  ['/', homeCopy.hero.title], ['/about', aboutCopy.title], ['/water', waterSeed.sections[0].title], ['/systems', 'מערכות'],
  ['/systems/manual-ro-vortex', 'מערכת ידנית: אוסמוזה הפוכה, כד זכוכית, ורטקס מגנטי והעשרה במימן'],
]) {
  const response = await fetch(root + path, { redirect: 'manual' })
  assert.equal(response.status, 200, path + ' serves a public page')
  const html = await response.text()
  assert.ok(html.includes(title), path + ' page title')
  for (const href of ['/courses/masa-banishima', '/water', '/systems']) {
    assert.ok(html.includes('href="' + href + '"'), path + ' site navigation ' + href)
  }
  if (path === '/') {
    assert.ok(html.includes('href="/about"'))
    assert.ok(!html.includes('id="about"'))
    assert.ok(!html.includes('נעים להכיר'))
    // V2 omits catalog/articles when no eligible public entries exist.
    const homeAnchors = [...html.matchAll(/<section\b[^>]*\bid="([^"]+)"/g)].map(match => match[1])
    assert.deepEqual(homeAnchors, ['space', ...['catalog', 'latest-articles'].filter(anchor => homeAnchors.includes(anchor)), 'explore'], 'v2 homepage section order; empty data sections omitted')
    for (const id of ['T', 'S1', 'H4', 'S2', 'S3', 'S5']) assert.ok(html.includes(homeDigitalSpaceCopy[id]), 'v2 homepage copy ' + id)
    if (homeAnchors.includes('catalog')) assert.ok(html.includes(homeDigitalSpaceCopy.H2), 'v2 catalog heading')
    // H3 is a substring of approved S5; reject standalone omitted copy, not substrings.
    for (const id of ['L', 'P1', 'P2', 'P3', 'H1', 'H3', 'H5', 'S4', 'S6', 'S7']) assert.ok(!html.includes('>' + homeDigitalSpaceCopy[id] + '<'), 'v2 omits standalone ' + id)
  }
  if (path === '/about') {
    for (const text of [...aboutCopy.paragraphs, aboutCopy.intro, ...aboutCopy.areas, aboutCopy.disclaimer]) {
      assert.ok(html.includes(text), '/about includes approved copy: ' + text)
    }
    assert.ok(html.includes('href="mailto:' + aboutCopy.email + '"'))
    assert.ok(html.includes('data-site-breadcrumbs'))
    assert.ok(html.includes('property="og:url"'))
  }
  if (path === '/water') assert.ok(html.includes('מים מרווים'))
  if (path === '/systems') {
    assert.ok(html.includes('href="/systems/manual-ro-vortex"'))
    for (const anchor of ['systems', 'guides']) assert.ok(html.includes('id="' + anchor + '"'), 'systems CMS section ' + anchor)
    assert.ok(!html.includes('id="explore"'), 'systems omits the removed bottom block')
    assert.match(html, /class="site-card-photo"><img[^>]+src=/, 'guide has an image card')
    assert.ok(html.includes('href="/courses"'), 'systems links to courses')
  }
  if (path === '/systems/manual-ro-vortex') {
    const canonicals = [...html.matchAll(/<link\b(?=[^>]*\brel="canonical")[^>]*>/g)]
    assert.equal(canonicals.length, 1, 'manual has exactly one canonical')
    for (const heading of ['עיקרון המימן', 'חיבור המימן', 'מדידות', 'בטיחות', 'סרטוני הדגמה']) {
      assert.ok(html.includes(heading), 'manual hydrogen section ' + heading)
    }
    assert.ok(html.includes('BWT Solo Max'))
    assert.doesNotMatch(html, /BWT Solo Max Balance|bwt-solo-max-balance/)
    assert.ok(html.includes('/images/systems/manual-ro-vortex-hero-v3.jpg'))
    assert.ok(html.includes('<bdi dir="ltr">ORP</bdi>'),'manual isolates ORP left-to-right')
    assert.doesNotMatch(html,/L5xYIPsKDGw|cb5HRGZWSJM|ZKe_Eb0SidI/)
    for (const id of ['Uey2f7YgNug', 'vUYeawp1gf8', 'y8I_OCgiWgg']) {
      assert.ok(html.includes('https://www.youtube-nocookie.com/embed/' + id), 'approved demo video ' + id)
    }

    assert.ok(canonicals[0][0].includes('href="' + new URL(path, process.env.SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL || 'https://gameofcreation.tech').href + '"'), 'manual canonical uses the configured origin')
  }
}

assert.equal((await fetch(root + '/missing-cms-' + suffix)).status, 404, 'missing CMS page is a real 404')

const consentPage = await query('/courses/masa-banishima/consent')
assert.equal(consentPage.status, 200)
const consentHtml = await consentPage.text()
assert.match(consentHtml, /520/)
assert.match(consentHtml, /הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן\. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון\./)
assert.doesNotMatch(consentHtml, /<form[^>]*\bnovalidate\b/i)
assert.match(consentHtml, /<input(?=[^>]*name="safety")(?=[^>]*\brequired\b)[^>]*>/)
assert.doesNotMatch(consentHtml, /name="safety"[^>]*\bchecked\b/)
assert.match(consentHtml, /כן, אני רוצה לקבל מיילים על קורסים ומפגשים חדשים של אהרון כהן \(כולל דיוור שיווקי\)\. אפשר להסיר בכל רגע\./)
assert.match(consentHtml, /<input(?=[^>]*name="marketing")(?![^>]*\brequired\b)(?![^>]*\bchecked\b)[^>]*>/)
assert.doesNotMatch(consentHtml, /name="marketing"[^>]*\brequired\b/)
assert.doesNotMatch(consentHtml, /name="marketing"[^>]*\bchecked\b/)

const postConsent = fields => fetch(root + '/courses/masa-banishima/consent/submit', {
  method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams(fields),
})
const missingSafety = await postConsent({firstName:'דנה', lastName:'בדיקה', email:'consent-' + suffix + '@example.invalid'})
assert.equal(missingSafety.status, 303)
assert.match(missingSafety.headers.get('location') ?? '', /error=/)

const payUrl = 'https://example.invalid/pay-' + suffix
const landingCourse = await legacyOfferingFixture({title:'Synthetic legacy landing',slug:'masa-banishima',growPageUrl:payUrl})
const acceptedConsent = await postConsent({
  safety:'on', firstName:'דנה', lastName:'בדיקה', email:'consent-' + suffix + '@example.invalid', phone:'050-0000001',
})
assert.equal(acceptedConsent.status, 303)
assert.equal(acceptedConsent.headers.get('location'), payUrl)
const consents = await read('/admin/api/course-consents?where[email][equals]=' + encodeURIComponent('consent-' + suffix + '@example.invalid'), {token:admin}, 200)
assert.equal(consents.totalDocs, 1)
assert.equal(consents.docs[0].wordingVersion, 'v1')
assert.equal(consents.docs[0].phone, '+972500000001')
assert.equal(consents.docs[0].marketingOptIn, false)
assert.equal(consents.docs[0].marketingWordingVersion, 'v1')
assert.equal(
  consents.docs[0].marketingWording,
  'כן, אני רוצה לקבל מיילים על קורסים ומפגשים חדשים של אהרון כהן (כולל דיוור שיווקי). אפשר להסיר בכל רגע.',
)
const marketingEmail = 'consent-mkt-' + suffix + '@example.invalid'
const tickedConsent = await postConsent({
  safety:'on', firstName:'דנה', lastName:'בדיקה', email:marketingEmail, marketing:'on',
})
assert.equal(tickedConsent.status, 303)
const tickedConsents = await read('/admin/api/course-consents?where[email][equals]=' + encodeURIComponent(marketingEmail), {token:admin}, 200)
assert.equal(tickedConsents.totalDocs, 1)
assert.equal(tickedConsents.docs[0].marketingOptIn, true)
assert.equal(tickedConsents.docs[0].marketingWordingVersion, 'v1')
await denied('/admin/api/course-consents', {token:learner})

const exportDenied = await query('/admin/api/payments-export', {token:learner})
assert.equal(exportDenied.status, 403)
const exportCsv = await query('/admin/api/payments-export', {token:admin})
assert.equal(exportCsv.status, 200)
assert.match(exportCsv.headers.get('content-type') ?? '', /text\/csv/)
const exportText = await exportCsv.text()
assert.match(exportText, /"Email"/)
assert.match(exportText, /"Marketing consent"/)
console.log('PASS public landing, consent record and payments CSV export.')

const welcomePage = await query('/courses/masa-banishima/welcome')
assert.equal(welcomePage.status, 200)
const welcomeHtml = await welcomePage.text()
assert.match(welcomeHtml, /noindex/)
assert.match(welcomeHtml, /ההרשמה הושלמה/)
assert.match(welcomeHtml, /chat\.whatsapp\.com\/F1vtwpZK33Z3ZZc3bA03Ie/)
assert.match(welcomeHtml, /לעמוד הכניסה|\/auth\/google\/attempt/)
assert.match(welcomeHtml, /עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי\./)
assert.match(consentHtml, /קוד מלגה/)
assert.doesNotMatch(consentHtml, /קוד מלגה \(הנחה מלאה\)/)
assert.match(consentHtml, /name="scholarshipCode"/)
assert.match(consentHtml, /קוד קופון מזינים בעמוד הבא\./)

await denied('/api/coupons', {token:learner})
const couponCode = 'FULL-' + suffix.toUpperCase()
const coupon = (await make('/api/coupons', {
  code: couponCode.toLowerCase(), course: landingCourse.id, maxUses: 1, active: true,
})).doc
assert.equal(coupon.code, couponCode)

const couponEmail = 'coupon-' + suffix + '@example.invalid'
const invalidCoupon = await postConsent({
  safety:'on', firstName:'נועה', lastName:'בדיקה', email:couponEmail, scholarshipCode:'NO-SUCH-' + suffix,
})
assert.equal(invalidCoupon.status, 303)
assert.match(invalidCoupon.headers.get('location') ?? '', /\/courses\/masa-banishima\/consent\?error=/)
const invalidLocation = new URL(invalidCoupon.headers.get('location'), 'http://local.invalid')
assert.match(invalidLocation.searchParams.get('error') ?? '', /קוד המלגה/)
const noConsent = await read('/admin/api/course-consents?where[email][equals]=' + encodeURIComponent(couponEmail), {token:admin}, 200)
assert.equal(noConsent.totalDocs, 0)

const redeem = await postConsent({
  safety:'on', firstName:'נועה', lastName:'בדיקה', email:couponEmail, phone:'050-0000002', scholarshipCode: couponCode.toLowerCase(),
})
assert.equal(redeem.status, 303)
assert.equal(new URL(redeem.headers.get('location') ?? '', 'http://local.invalid').pathname, '/courses/masa-banishima/welcome')

const couponConsents = await read('/admin/api/course-consents?where[email][equals]=' + encodeURIComponent(couponEmail), {token:admin}, 200)
assert.equal(couponConsents.totalDocs, 1)
const payments = await read('/admin/api/payments?where[loginEmail][equals]=' + encodeURIComponent(couponEmail), {token:admin}, 200)
assert.equal(payments.totalDocs, 1)
assert.equal(payments.docs[0].provider, 'coupon')
assert.equal(Number(payments.docs[0].sum), 0)
assert.equal(payments.docs[0].asmachta, 'קופון')
assert.equal(payments.docs[0].outcome, 'enrolled')
assert.match(String(payments.docs[0].consentStatus ?? ''), /^כן/)
const learners = await read('/admin/api/users?where[email][equals]=' + encodeURIComponent(couponEmail), {token:admin}, 200)
assert.equal(learners.totalDocs, 1)
assert.equal(learners.docs[0].source, 'coupon')
const enrollments = await read('/admin/api/enrollments?where[user][equals]=' + learners.docs[0].id, {token:admin}, 200)
assert.equal(enrollments.docs.some(row => (row.course?.id ?? row.course) === landingCourse.id), true)
const used = await read('/api/coupons/' + coupon.id, {token:admin}, 200)
assert.equal(used.uses, 1)

const again = await postConsent({
  safety:'on', firstName:'נועה', lastName:'בדיקה', email:couponEmail, scholarshipCode: couponCode,
})
assert.equal(again.status, 303)
assert.equal(new URL(again.headers.get('location') ?? '', 'http://local.invalid').pathname, '/courses/masa-banishima/welcome')
const usedAgain = await read('/api/coupons/' + coupon.id, {token:admin}, 200)
assert.equal(usedAgain.uses, 1)
const paymentsAgain = await read('/admin/api/payments?where[loginEmail][equals]=' + encodeURIComponent(couponEmail), {token:admin}, 200)
assert.equal(paymentsAgain.totalDocs, 1)

const exhaustedEmail = 'coupon-ex-' + suffix + '@example.invalid'
const exhausted = await postConsent({
  safety:'on', firstName:'עמית', lastName:'בדיקה', email:exhaustedEmail, scholarshipCode: couponCode,
})
assert.equal(exhausted.status, 303)
const exhaustedError = new URL(exhausted.headers.get('location') ?? '', 'http://local.invalid').searchParams.get('error') ?? ''
assert.match(exhaustedError, /מוצה/)

const openCoupon = (await make('/api/coupons', {
  code: 'GRANT-' + suffix.toUpperCase(), course: landingCourse.id, maxUses: 1, active: true,
})).doc
const adminDenied = await postConsent({
  safety:'on', firstName:'מנהל', lastName:'בדיקה', email:adminEmail, scholarshipCode: openCoupon.code,
})
assert.equal(adminDenied.status, 303)
assert.match(new URL(adminDenied.headers.get('location') ?? '', 'http://local.invalid').searchParams.get('error') ?? '', /כתובת זו/)
const openAfter = await read('/api/coupons/' + openCoupon.id, {token:admin}, 200)
assert.equal(openAfter.uses, 0)

const raceCoupon = (await make('/api/coupons', {
  code: 'RACE-' + suffix.toUpperCase(), course: landingCourse.id, maxUses: 1,
})).doc
const race = await Promise.all(['a', 'b'].map(tag => postConsent({
  safety:'on', firstName:'נועה', lastName:'בדיקה', email:tag + '-' + suffix + '@example.invalid',
  scholarshipCode:raceCoupon.code,
})))
assert.equal(race.filter(response => response.headers.get('location') === '/courses/masa-banishima/welcome').length, 1)
assert.equal((await read('/api/coupons/' + raceCoupon.id, {token:admin}, 200)).uses, 1)

const repeatEmail = 'repeat-' + suffix + '@example.invalid'
const repeatCoupons = await Promise.all(['SAME-A-', 'SAME-B-'].map(async prefix => (await make('/api/coupons', {
  code: prefix + suffix.toUpperCase(), course: landingCourse.id, maxUses: 1,
})).doc))
const repeats = await Promise.all(repeatCoupons.map(({code}) => postConsent({
  safety:'on', firstName:'נועה', lastName:'בדיקה', email:repeatEmail, scholarshipCode:code,
})))
assert(repeats.every(response => response.headers.get('location') === '/courses/masa-banishima/welcome'))
const totals = await Promise.all(repeatCoupons.map(({id}) => read('/api/coupons/' + id, {token:admin}, 200)))
assert.equal(totals[0].uses + totals[1].uses, 1)
const repeatedPayments = await read('/admin/api/payments?where[loginEmail][equals]=' + encodeURIComponent(repeatEmail), {token:admin}, 200)
assert.equal(repeatedPayments.totalDocs, 1)

const guesses = await Promise.all(Array.from({length: 9}, (_, index) => postConsent({
  safety:'on', firstName:'נועה', lastName:'בדיקה', email:'guess-' + index + '-' + suffix + '@example.invalid',
  scholarshipCode:'MISSING-' + suffix,
})))
assert(guesses.some(response => new URL(response.headers.get('location'), 'http://local.invalid')
  .searchParams.get('error')?.includes('יותר מדי ניסיונות')))

const csvAfter = await query('/admin/api/payments-export', {token:admin})
assert.equal(csvAfter.status, 200)
const csvBody = await csvAfter.text()
assert.match(csvBody, new RegExp(couponEmail.replace('.', '\\.')))
assert.match(csvBody, /"Coupon"/)
assert.match(csvBody, /"Consent"/)
assert.match(csvBody, /"Yes(?:,|")/)
assert.doesNotMatch(csvBody, new RegExp(couponCode, 'i'))
console.log('PASS full-discount coupon enrollment, welcome page and CSV export.')

const health = await query('/api/health')
assert.equal(health.status, 200)
assert.equal((await health.json()).status, 'ok')
assert.match(health.headers.get('x-request-id') ?? '', /^[a-f0-9-]{36}$/i)
const deepUrl = root + '/api/health/deep'
const token = process.env.HEALTH_TOKEN
assert.equal((await fetch(deepUrl)).status, token ? 401 : 404)
if (token) {
  const deep = await fetch(deepUrl, {headers:{authorization:'Bearer ' + token}})
  assert.equal(deep.status, 503, 'Dev schema push has no current migration ledger')
  assert.deepEqual(await deep.json(), {status:'degraded', database:'ok',
    migrations:'unverified_or_stale', migrationExtras:[], outbox:null, emails:null, lastRun:null, r2:'ok'})
}
console.log('PASS cheap health and authenticated deep health with R2 reachability and stale migration detection.')

await runThemeSitewideHttpSmoke()

// Missing/inaccessible course/lesson must return real 404, not 200 skeleton or login redirect
const learnerCookie = 'payload-token=' + learner
const missingSerial = 2147483646
const missingCourse = await fetch(root + '/learn/' + missingSerial, {headers: {cookie: learnerCookie}, redirect: 'manual'})
assert.equal(missingCourse.status, 404, 'missing course returns 404, got ' + missingCourse.status)
await missingCourse.text()
const missingLesson = await fetch(root + '/learn/' + course.id + '/' + missingSerial, {headers: {cookie: learnerCookie}, redirect: 'manual'})
assert.equal(missingLesson.status, 404, 'missing lesson returns 404, got ' + missingLesson.status)
await missingLesson.text()
console.log('PASS missing course/lesson returns 404 (no soft 404 from route-level loading)')

// Video course: missing lesson query must return real 404 before Suspense commits 200
const videoCourse = (await make('/api/courses', {title: 'וידאו ' + suffix, state: 'draft', format: 'video'})).doc
await make('/api/lessons', {
  title: 'שיעור וידאו', course: videoCourse.id, position: 10,
  youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
})
await publish(videoCourse.id)
await make('/api/enrollments', {course: videoCourse.id, user: learnerUser.id})
const missingLessonQuery = await fetch(root + '/learn/' + videoCourse.id + '?lesson=' + missingSerial, {headers: {cookie: learnerCookie}, redirect: 'manual'})
assert.equal(missingLessonQuery.status, 404, 'video course missing lesson query returns 404, got ' + missingLessonQuery.status + ': ' + await missingLessonQuery.text())
console.log('PASS video course missing lesson query returns 404 (no soft 404 from Suspense skeleton)')

if (webhookSecret) {
  execFileSync(process.execPath, ['staging/pilot-smoke.mjs'], {stdio:'inherit',timeout:35000,
    env:{...process.env,PILOT_BASE_URL:root,PILOT_MEDIA_PATH:mediaDownloadPath,PILOT_WEBHOOK_EXPECT:'enabled'}})
}

// Exercise the registered route through real Payload authentication, not only
// its handler. These requests must never provision fixtures or accept IDs.
for (const opts of [{}, {token:learner}, {token:learner, path:'?userId=1&role=admin'}]) {
  const denied=await query('/admin/api/survey-parity-verify'+(opts.path || ''),opts)
  assert.equal(denied.status,403)
  assert.equal(denied.headers.get('cache-control'),'private, no-store')
}
const liveParity=await query('/admin/api/survey-parity-verify',{token:admin})
assert.equal(liveParity.status,200)
assert.equal(liveParity.headers.get('cache-control'),'private, no-store')
const liveParityProof=await liveParity.json()
assert.equal(liveParityProof.ok,true)
assert.deepEqual(Object.keys(liveParityProof).sort(),['catalog','ok','parity','state'])
assert.equal((await query('/admin/api/survey-parity-verify?assignment=1',{token:admin})).status,400)
assert.equal((await query('/admin/api/survey-staging-fixture',{method:'POST',token:admin})).status,403,'local HTTP cannot seed staging fixtures')
console.log('PASS real HTTP admin parity route, learner/IDOR denial, no-store aggregates and staging fixture gate')
