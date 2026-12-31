import {journeySeedCopy} from '../site/journey.ts'
import {journeySource} from './journey-source.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import test from 'node:test'
import {pathToFileURL} from 'node:url'
import {consentPath, isRegistrationOpen, landingPriceLabel} from '../landing/site.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const page = journeySource()
const consentPage = read('../app/(landing)/courses/masa-banishima/consent/page.tsx')
const submitRoute = read('../app/(landing)/courses/masa-banishima/consent/submit/route.ts')
const envExample = read('../.env.example')

const closedValues = ['false', 'FALSE', ' False ', '\tfalse\n', '0', ' 0 ', 'no', 'NO', 'off', 'Off', 'closed', ' CLOSED ']

test('registration parser defaults to open for unset, empty and unparseable values', (t) => {
  const previous = process.env.REGISTRATION_OPEN
  t.after(() => {
    if (previous === undefined) delete process.env.REGISTRATION_OPEN
    else process.env.REGISTRATION_OPEN = previous
  })
  delete process.env.REGISTRATION_OPEN
  assert.equal(isRegistrationOpen(), true)
  for (const env of [
    {},
    {REGISTRATION_OPEN: undefined},
    {REGISTRATION_OPEN: ''},
    {REGISTRATION_OPEN: '   '},
    {REGISTRATION_OPEN: 'true'},
    {REGISTRATION_OPEN: 'TRUE'},
    {REGISTRATION_OPEN: '1'},
    {REGISTRATION_OPEN: 'yes'},
    {REGISTRATION_OPEN: 'open'},
    {REGISTRATION_OPEN: 'garbage'},
  ]) {
    assert.equal(isRegistrationOpen(env), true, `should stay open for ${JSON.stringify(env)}`)
  }
  // A non-string value is never an explicit close.
  assert.equal(isRegistrationOpen({REGISTRATION_OPEN: 0}), true)
})

test('registration parser closes only for trimmed case-insensitive false-like values', () => {
  for (const value of closedValues) {
    assert.equal(isRegistrationOpen({REGISTRATION_OPEN: value}), false, `should close for ${JSON.stringify(value)}`)
  }
})

test('landing body reads the switch at render with request-time CMS and literal revalidation ceiling', () => {
  assert.ok(page.includes('isRegistrationOpen') && page.includes("from '../../../../landing/site'"))
  const componentStart = page.indexOf('export function JourneyBody(')
  assert.ok(componentStart !== -1)
  const callIndex = page.indexOf("const registrationOpen = offering ? offering.state==='open' && checkoutActive : isRegistrationOpen() && checkoutActive")
  assert.ok(callIndex > componentStart, 'the switch must be read inside the render function')
  assert.equal(page.split('isRegistrationOpen()').length - 1, 1, 'no module-level env read')
  assert.ok(page.includes("export const dynamic = 'force-dynamic'"))
  assert.ok(page.includes('export const revalidate = 300'))
  assert.doesNotMatch(page, /revalidate = landingRevalidateSeconds/)
})

test('landing keeps the experience and nav mounted in both registration states', () => {
  // These components hold local navigation, reveal and sharing behavior,
  // not a purchase CTA, so the switch must never unmount them.
  assert.match(page, /<LandingExperience \/>/)
  assert.match(page, /<LandingNav\s*\/>/)
  assert.doesNotMatch(page, /registrationOpen \? <LandingExperience/)
  assert.doesNotMatch(page, /registrationOpen \? <LandingNav/)
  // No changes to the login component or its routes from this switch.
  assert.doesNotMatch(page, /\/login/)
})

test('every public checkout CTA and price stays inside an open-only branch', () => {
  const saveSpot = '<a className="button primary save-spot" href="/courses/masa-banishima/consent">שמרו לי מקום <span aria-hidden="true">↗</span></a>'
  const unit = `<span className="save-spot-with-price">${saveSpot}<span className="cta-price">{landingPriceLabel}</span></span>`
  assert.equal(landingPriceLabel, '360 ₪')
  assert.equal(page.split(unit).length - 1, 2, 'both OPEN CTAs keep the original markup')
  assert.equal(page.split('/courses/masa-banishima/consent').length - 1, 2)
  assert.equal((page.match(/registrationOpen \? \(\s*<>\s*<span className="badge">/g) ?? []).length, 1)
  assert.match(page, /registrationOpen \? \(\s*<>\s*<span className="badge"><span className="pin"><\/span> ההרשמה פתוחה<\/span>/)
  assert.match(page, /<span className="save-spot-with-price"><a className="button primary save-spot"[\s\S]*?<\/span>\}\s*<p className="registration-note" id="details-registration-note">[\s\S]*?<\/p>\s*<\/>\s*\) : \(/)
})

test('closed landing copy replaces open badge, line and FAQ sentence', () => {
  assert.match(page, /<span className="badge"><span className="pin"><\/span> ההרשמה למחזור הבא תיפתח בקרוב<\/span>/)
  assert.match(page, /<p>ההרשמה למחזור הבא תיפתח בקרוב\. המועד החדש יפורסם בקרוב\.<\/p>/)
  assert.match(page, /<\/> : <>ההרשמה למחזור הבא תיפתח בקרוב\. המועד החדש יפורסם בקרוב\.<\/>\}/)

  const faqStart = page.indexOf('מתי זה מתחיל וכמה זה עולה?')
  const faqEnd = page.indexOf('</details>', faqStart)
  const faq = page.slice(faqStart, faqEnd)
  const closedFaq = faq.slice(faq.lastIndexOf(' : <>') + ' : <>'.length)
  assert.ok(closedFaq.includes('ההרשמה למחזור הבא תיפתח בקרוב. המועד החדש יפורסם בקרוב.'))
  assert.doesNotMatch(closedFaq, /520|landingPriceLabel|שמרו לי מקום|לתשלום/)
  assert.doesNotMatch(page, /\/interest|interestFormOpen|marketingOptInWordingS8/)
})

test('consent page keeps metadata and the open form, and shows a form-free closed page', () => {
  assert.match(consentPage, /export const metadata: Metadata = metadataForContent\(/)
  assert.ok(consentPage.includes('title: `אישור לפני תשלום | ${landingTitle}`'))
  assert.ok(consentPage.includes('robots: {index: false, follow: false}'))

  const componentStart = consentPage.indexOf('export default async function ConsentPage(')
  assert.ok(componentStart !== -1)
  const searchParamsIndex = consentPage.indexOf('const {error} = await searchParams')
  assert.ok(searchParamsIndex > componentStart)
  const guardIndex = consentPage.indexOf('if (!isRegistrationOpen() || !await legacyCheckoutIsActive()) {', componentStart)
  assert.ok(guardIndex > searchParamsIndex, 'the switch is read per request, after awaiting searchParams')
  const closedStart = consentPage.indexOf('return <>', guardIndex)
  const openStart = consentPage.indexOf('return <>', closedStart + 1)
  const closed = consentPage.slice(closedStart, openStart)
  const open = consentPage.slice(openStart)

  assert.match(closed, /dir="rtl"/)
  assert.ok(closed.includes('ההרשמה למחזור הבא תיפתח בקרוב'))
  assert.ok(closed.includes('<a href={landingPath}>חזרה לדף הקורס'))
  assert.ok(!closed.includes('<LearnerThemeControl'), 'theme control belongs to the shared layout')
  assert.ok(closed.includes('עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.'))
  assert.doesNotMatch(closed, /<form|consentSubmitPath|landingPriceLabel|safetyWording|scholarshipCode/)
  assert.ok(open.includes('<form id="consent-form" method="post" action={consentSubmitPath} className="consent-form">'))
  assert.ok(open.includes('{landingPriceLabel}'))
})

test('submit route guards before parsing, DB access, coupon redemption and consent recording', () => {
  const postStart = submitRoute.indexOf('export async function POST(')
  assert.ok(postStart !== -1)
  const guard = submitRoute.indexOf('if (!isRegistrationOpen() || !await legacyCheckoutIsActive()) {', postStart)
  assert.ok(guard > postStart, 'closed guard must be the first statement in POST')
  assert.match(submitRoute, /new Response\(null, \{status: 303, headers: \{Location: consentPath, 'Cache-Control': 'no-store'\}\}\)/)

  for (const [name, marker] of [
    ['form parsing', 'request.formData()'],
    ['database access', 'getPayload('],
    ['coupon redemption', 'redeemFullDiscountCoupon('],
    ['consent recording', 'recordConsentAndPaymentUrl('],
  ]) {
    const at = submitRoute.indexOf(marker, postStart)
    assert.ok(at > guard, `${name} must come after the closed guard`)
  }
  const openBranch = submitRoute.slice(submitRoute.indexOf('const data = await request.formData()'))
  assert.ok(openBranch.includes('redeemFullDiscountCoupon('))
  assert.ok(openBranch.includes('recordConsentAndPaymentUrl(parsed.value)'))
})

// Call the real handler body with inert stubs: the closed branch must not touch them.
// The route's Next/Payload imports are replaced, but its own code is executed verbatim.
async function loadSubmitHandler() {
  const siteUrl = new URL('../landing/site.ts', import.meta.url).href
  const screeningConfigUrl = 'data:text/javascript;base64,' + Buffer.from(`
export const screeningPath = '/courses/masa-banishima/screening'
export function isScreeningEnabled() { return false }
`).toString('base64')
  const body = submitRoute.slice(submitRoute.indexOf('function back('))
    .replace('function back(error: string)', 'function back(error)')
    .replace('let screeningRecordId: number | undefined', 'let screeningRecordId')
  const source = `
import {growMakeFeatureEnabled} from '${new URL('../offering/grow-make-config.ts', import.meta.url).href}'
import {consentPath, isRegistrationOpen} from '${siteUrl}'
import {isScreeningEnabled, screeningPath} from '${screeningConfigUrl}'
export const legacyCheckoutIsActive = async () => true
export const legacyOffering = async () => null
export const calls = []
export function getPayload() { calls.push('getPayload'); throw new Error('unexpected DB access') }
export const config = {}
export function parseConsentForm() { calls.push('parseConsentForm'); return {ok: false, error: 'stubbed-invalid'} }
export function recordConsentAndPaymentUrl() { calls.push('recordConsentAndPaymentUrl'); throw new Error('unexpected consent record') }
export const COUPON_ERRORS = {unavailable: 'unavailable'}
export function redeemFullDiscountCoupon() { calls.push('redeemFullDiscountCoupon'); throw new Error('unexpected coupon redemption') }
${body.replace('export async function POST(request: Request)', 'export async function POST(request)')}
`
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
}

test('closed POST returns 303 to consent without touching form, DB, coupon or consent code', async (t) => {
  const handler = await loadSubmitHandler()
  const previous = process.env.REGISTRATION_OPEN
  t.after(() => {
    if (previous === undefined) delete process.env.REGISTRATION_OPEN
    else process.env.REGISTRATION_OPEN = previous
  })
  process.env.REGISTRATION_OPEN = 'false'
  handler.calls.length = 0
  const response = await handler.POST(new Request('http://local.invalid/consent/submit', {method: 'POST'}))
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), consentPath)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(await response.text(), '')
  assert.deepEqual(handler.calls, [])
})

test('open POST still reaches the original parsing path', async (t) => {
  const handler = await loadSubmitHandler()
  const previous = process.env.REGISTRATION_OPEN
  t.after(() => {
    if (previous === undefined) delete process.env.REGISTRATION_OPEN
    else process.env.REGISTRATION_OPEN = previous
  })
  process.env.REGISTRATION_OPEN = 'true'
  handler.calls.length = 0
  const form = new FormData()
  form.set('email', 'learner@example.invalid')
  const response = await handler.POST(new Request('http://local.invalid/consent/submit', {method: 'POST', body: form}))
  assert.deepEqual(handler.calls, ['parseConsentForm'])
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), consentPath + '?error=stubbed-invalid')
})

// Render both real pages: transpile the actual TSX with TypeScript, keep the real
// react/jsx-runtime and react-dom/server, and stub only the browser client components.
// All module URLs are base64 data URLs so quotes inside the generated source cannot
// break the import specifier.
async function renderPages({googleConfigured = false, user = null} = {}) {
  const ts = await import('typescript')
  const require = createRequire(import.meta.url)
  const reactUrl = pathToFileURL(require.resolve('react')).href
  const jsxRuntimeUrl = pathToFileURL(require.resolve('react/jsx-runtime')).href
  const reactDomServer = await import(pathToFileURL(require.resolve('react-dom/server')).href)
  const renderToStaticMarkup = reactDomServer.renderToStaticMarkup ?? reactDomServer.default.renderToStaticMarkup
  assert.equal(typeof renderToStaticMarkup, 'function', 'react-dom/server should expose renderToStaticMarkup')

  const moduleUrl = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  const siteUrl = new URL('../landing/site.ts', import.meta.url).href
  const marketingOptInUrl = new URL('../landing/marketing-opt-in.ts', import.meta.url).href
  const stubUrl = (name) => moduleUrl(`
import React from '${reactUrl}'
export const ${name} = () => React.createElement('div', {'data-stub': '${name}'})
`)

  const replaceSpecifier = (source, specifier, url) => {
    const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`(['"])${escaped}\\1`, 'g')
    assert.ok(source.match(pattern), `source should still import ${specifier}`)
    return source.replace(pattern, `'${url}'`)
  }

  const load = async (path, replacements) => {
    let source = read(path).replace(/^import .*GenericScreening.*$/mg, 'const GenericScreening = () => {throw Error("unexpected migrated screening")}; const GenericScreeningStop = GenericScreening').replace(/^import .*genericScreeningPost.*$/mg, 'const genericScreeningPost = () => {throw Error("unexpected migrated screening")}').replace(/^import .*GenericConsent.*$/mg, 'const GenericConsent = () => {throw Error("unexpected migrated consent")}').replace(/^import .*genericConsentPost.*$/mg, 'const genericConsentPost = () => {throw Error("unexpected migrated checkout")}').replace(/^import \{legacyOffering\} from .*$/mg, 'const legacyOffering = async () => null').replace(/^import \{legacyCheckoutIsActive\} from .*$/m, 'const legacyCheckoutIsActive = async () => true')
    source = source.replace(/from (['"])(?:\.\.\/)+site\/seo\1/g, `from '${new URL('../site/seo.ts', import.meta.url).href}'`)
    source = source.replace(/from (['"])(?:\.\.\/)+waitlist\/copy\1/g, `from '${new URL('../waitlist/copy.ts', import.meta.url).href}'`)
    source = source.replace(/from (['"])(?:\.\.\/)+waitlist\/masa-copy\.ts\1/g, `from '${new URL('../waitlist/masa-copy.ts', import.meta.url).href}'`)
    source = source.replaceAll("'../../../../content/masa-cancellation-copy.ts'", JSON.stringify(new URL('../content/masa-cancellation-copy.ts', import.meta.url).href))
    source = source.replace(/^import directCopy from .*$/m, 'const directCopy = '+JSON.stringify(JSON.parse(readFileSync(new URL('../content/masa-direct-approved-copy.json',import.meta.url),'utf8'))))
    source = source.replace(/^import approvedShortCopy from .*$/m, 'const approvedShortCopy = '+JSON.stringify(JSON.parse(readFileSync(new URL('../content/masa-short-approved-copy.json',import.meta.url),'utf8'))))
    const emphasisJS = ts.transpileModule(read('../site/emphasis.tsx'), {compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText
      .replace(/(['"])react\/jsx-runtime\1/g, `'${jsxRuntimeUrl}'`)
      .replace(/(['"])react\1/g, `'${reactUrl}'`)
      .replace(/(['"])\.\.\/shared\/emphasis\.ts\1/g, `'${new URL('../shared/emphasis.ts',import.meta.url).href}'`)
    source = source.replace(/from (['"])(?:\.\.\/)+site\/emphasis\1/g, `from '${moduleUrl(emphasisJS)}'`)
    for (const [specifier, url] of replacements) source = replaceSpecifier(source, specifier, url)
    const js = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText
    const withRuntime = js.replace(/(['"])react\/jsx-runtime\1/g, `'${jsxRuntimeUrl}'`)
    assert.notEqual(withRuntime, js, 'transpiled JSX should import react/jsx-runtime')
    return import(moduleUrl(withRuntime))
  }

  const landing = await load('../app/(landing)/courses/masa-banishima/body.tsx', [
    ['./_components/experience', stubUrl('LandingExperience')],
    ['./_components/LandingNav', stubUrl('LandingNav')],
    ['./_components/Testimonials', moduleUrl("export const meetingTime = ''; export function Testimonials(){throw Error('short landing remains off')} export const ResearchLink = Testimonials")],
    ['../../../../landing/site', siteUrl],
  ])
  const consent = await load('../app/(landing)/courses/masa-banishima/consent/page.tsx', [
    ['../../../../../offering/grow-make-config',new URL('../offering/grow-make-config.ts',import.meta.url).href],
    ['../../../../../simulation/config', moduleUrl('export const paymentSimulationEnabled = () => false')],
    ['../../../../../simulation/policy', moduleUrl('export const simulationLearner = async () => {throw Error("unexpected simulation")}')],
    ['next/headers', moduleUrl('export const headers = async () => new Headers()')],
    ['next/navigation', moduleUrl('export function redirect(url) { throw new Error("redirect:" + url) }')],
    ['payload', moduleUrl(`export async function getPayload() { return {auth: async () => ({user: ${JSON.stringify(user)}})} }`)],
    ['../../../../../payload.config', moduleUrl('export default {}')],
    ['../../../../../auth/google-config', moduleUrl(`export const googleConfig = () => ${googleConfigured ? '({})' : 'null'}; export const googleRegistrationPath = "/courses/masa-banishima/consent"`)],
    ['../../../../../landing/marketing-opt-in', marketingOptInUrl],
    ['../../../../../landing/site', siteUrl],
  ])

  return {
    landing: (checkoutActive = true) => renderToStaticMarkup(landing.JourneyBody({copy:journeySeedCopy, checkoutActive})),
    consent: async () => renderToStaticMarkup(await consent.default({searchParams: Promise.resolve({})})),
  }
}

test('rendered landing and consent pages switch copy and controls with the env value', async (t) => {
  const pages = await renderPages()
  const previousValue = process.env.REGISTRATION_OPEN
  t.after(() => {
    if (previousValue === undefined) delete process.env.REGISTRATION_OPEN
    else process.env.REGISTRATION_OPEN = previousValue
  })

  process.env.REGISTRATION_OPEN = 'true'
  const openLanding = pages.landing()
  assert.equal(openLanding.split('save-spot-with-price').length - 1, 2)
  assert.ok(openLanding.includes('שמרו לי מקום'))
  assert.ok(openLanding.includes('data-stub="LandingExperience"'))
  assert.ok(openLanding.includes('data-stub="LandingNav"'))
  assert.ok(openLanding.includes('ההרשמה פתוחה'))

  process.env.REGISTRATION_OPEN = ' false '
  const closedLanding = pages.landing()
  assert.doesNotMatch(closedLanding, /save-spot-with-price|שמרו לי מקום|360|ההרשמה פתוחה/)
  assert.ok(closedLanding.includes('ההרשמה למחזור הבא תיפתח בקרוב'))
  assert.ok(closedLanding.includes('המועד החדש יפורסם בקרוב'))
  assert.ok(closedLanding.includes('data-stub="LandingExperience"'))
  assert.ok(closedLanding.includes('data-stub="LandingNav"'))

  process.env.REGISTRATION_OPEN = 'true'
  const openConsent = await pages.consent()
  assert.ok(openConsent.includes('consent-form'))
  assert.ok(openConsent.includes('360'))
  assert.ok(openConsent.includes('scholarshipCode'))

  process.env.REGISTRATION_OPEN = 'false'
  const closedConsent = await pages.consent()
  assert.ok(closedConsent.includes('ההרשמה למחזור הבא תיפתח בקרוב'))
  assert.ok(closedConsent.includes('חזרה לדף הקורס'))
  assert.ok(!closedConsent.includes('data-stub="LearnerThemeControl"'), 'body does not duplicate shell theme control')
  assert.doesNotMatch(closedConsent, /consent-form|360|scholarshipCode|המשך לתשלום/)
})

test('ops docs and env example describe the runtime switch without secrets', () => {
  assert.match(envExample, /^# REGISTRATION_OPEN=true$/m)
  const runbook = read('../docs/runbooks/registration-switch.md')
  for (const marker of [
    'REGISTRATION_OPEN=false',
    'srv-dc5t55s9v7es73btkb3g',
    'https://api.render.com/v1/services/srv-dc5t55s9v7es73btkb3g/env-vars/REGISTRATION_OPEN',
    '{"value":"false"}',
    'deploy',
    'restart',
    'ISR',
    '5 דקות',
    'ההרשמה למחזור הבא תיפתח בקרוב',
    '303',
    'no-store',
    'REGISTRATION_OPEN=true',
  ]) {
    assert.ok(runbook.includes(marker), `runbook should mention ${marker}`)
  }
  // The production service is identified by ID only; tdspace is not assumed to be production.
  assert.doesNotMatch(runbook, /\btdspace\b/)
  assert.doesNotMatch(runbook, /Bearer\s+\S+|api-key|token=/i)
})


test('real consent page routes signed-out Google visitors and prefills only an enabled learner', async t => {
  const previous = process.env.REGISTRATION_OPEN
  t.after(() => previous === undefined ? delete process.env.REGISTRATION_OPEN : process.env.REGISTRATION_OPEN = previous)
  process.env.REGISTRATION_OPEN = 'true'
  for (const user of [null, {role: 'admin'}, {role: 'learner', disabled: true}]) {
    const pages = await renderPages({googleConfigured: true, user})
    await assert.rejects(pages.consent(), error => error.message === 'redirect:/login?next=%2Fcourses%2Fmasa-banishima%2Fconsent')
  }
  const pages = await renderPages({googleConfigured: true, user: {role: 'learner', disabled: false, email: 'synthetic@example.invalid'}})
  assert.match(await pages.consent(), /value="synthetic@example.invalid"/)
  process.env.REGISTRATION_OPEN = 'false'
  const closed = await renderPages({googleConfigured: true})
  assert.match(await closed.consent(), /ההרשמה למחזור הבא תיפתח בקרוב/)
})

test('restored paused course shows closed registration even with the global switch open', async t => {
  const previous = process.env.REGISTRATION_OPEN
  t.after(() => {if (previous === undefined) delete process.env.REGISTRATION_OPEN; else process.env.REGISTRATION_OPEN = previous})
  process.env.REGISTRATION_OPEN = 'true'
  const pages = await renderPages()
  assert.doesNotMatch(pages.landing(false), /href="\/courses\/masa-banishima\/consent"/)
  assert.match(pages.landing(true), /href="\/courses\/masa-banishima\/consent"/)
})
