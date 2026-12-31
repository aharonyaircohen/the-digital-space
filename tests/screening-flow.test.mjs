import {journeySeedCopy} from '../site/journey.ts'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import test from 'node:test'
import {pathToFileURL} from 'node:url'
import {coursePageHref, helpEmail} from '../app/(learner)/_components/auth-notices.ts'
import {screeningPath, screeningStopPath} from '../landing/screening-config.ts'
import {verifyScreeningToken} from '../landing/screening-token.ts'
import {consentPath, landingPath} from '../landing/site.ts'

// Synthetic config, secret, questions and requests only. No real course,
// legal, learner or production data.
const version = 'synthetic-test-v1'
const secret = 'synthetic-payload-secret-for-tests-only'
const config = {
  version,
  draft: false,
  intro: 'פתיחה סינתטית לבדיקה בלבד.',
  questions: [1, 2, 3].map((n) => ({id: `q${n}`, text: `שאלת בדיקה ${n}`})),
  stopTitle: 'כותרת עצירה סינתטית',
  stopBody: 'גוף עצירה סינתטי לבדיקה בלבד.',
}
const baseEnv = {NODE_ENV: 'test', REGISTRATION_OPEN: 'true', SCREENING_ENABLED: undefined, SCREENING_CONFIG_JSON: undefined, PAYLOAD_SECRET: undefined}
const enabledEnv = {...baseEnv, SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: JSON.stringify(config), PAYLOAD_SECRET: secret}
const now = () => Math.floor(Date.now() / 1000) + 2

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
let moduleCounter = 0
const moduleUrl = (source) => 'data:text/javascript;base64,'
  + Buffer.from(`${source}\n// module ${++moduleCounter}`).toString('base64')

function replaceSpecifier(source, specifier, url) {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(['"])${escaped}\\1`, 'g')
  assert.ok(source.match(pattern), `source should still import ${specifier}`)
  return source.replace(pattern, `'${url}'`)
}

async function loadTs(path, replacements) {
  const ts = await import('typescript')
  let source = read(path).replace(/from (['"])(?:\.\.\/)+offering\/grow-make-config\1/g, `from '${new URL('../offering/grow-make-config.ts',import.meta.url).href}'`).replace(/^import .*GenericScreening.*$/mg, 'const GenericScreening = () => {throw Error("unexpected migrated screening")}; const GenericScreeningStop = GenericScreening').replace(/^import .*genericScreeningPost.*$/mg, 'const genericScreeningPost = () => {throw Error("unexpected migrated screening")}').replace(/^import .*GenericConsent.*$/mg, 'const GenericConsent = () => {throw Error("unexpected migrated consent")}').replace(/^import .*genericConsentPost.*$/mg, 'const genericConsentPost = () => {throw Error("unexpected migrated checkout")}').replace(/^import \{legacyOffering\} from .*$/mg, 'const legacyOffering = async () => null').replace(/^import \{legacyCheckoutIsActive\} from .*$/m, 'const legacyCheckoutIsActive = async () => true')
  source = source.replace(/from (['"])(?:\.\.\/)+site\/seo\1/g, `from '${new URL('../site/seo.ts', import.meta.url).href}'`)
    source = source.replace(/from (['"])(?:\.\.\/)+waitlist\/copy\1/g, `from '${new URL('../waitlist/copy.ts', import.meta.url).href}'`)
    source = source.replace(/from (['"])(?:\.\.\/)+waitlist\/masa-copy\.ts\1/g, `from '${new URL('../waitlist/masa-copy.ts', import.meta.url).href}'`)
    source = source.replaceAll("'../../../../content/masa-cancellation-copy.ts'", JSON.stringify(new URL('../content/masa-cancellation-copy.ts', import.meta.url).href))
    source = source.replace(/^import directCopy from .*$/m, 'const directCopy = '+JSON.stringify(JSON.parse(readFileSync(new URL('../content/masa-direct-approved-copy.json',import.meta.url),'utf8'))))
    source = source.replace(/^import approvedShortCopy from .*$/m, 'const approvedShortCopy = '+JSON.stringify(JSON.parse(readFileSync(new URL('../content/masa-short-approved-copy.json',import.meta.url),'utf8'))))
    for (const [specifier, url] of replacements) source = replaceSpecifier(source, specifier, url)
  const js = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText
  return import(moduleUrl(js))
}

async function withEnv(values, run) {
  const previous = new Map()
  for (const [name, value] of Object.entries(values)) {
    previous.set(name, process.env[name])
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  try {
    return await run()
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

function formBody(entries) {
  const params = new URLSearchParams()
  for (const [name, value] of entries) params.append(name, value)
  return params.toString()
}
const answerEntries = (answers = ['no', 'no', 'no']) => [
  ['version', version],
  ...answers.map((answer, index) => [`answer_q${index + 1}`, answer]),
]
const validForm = () => formBody(answerEntries())

function postRequest(body, contentType = 'application/x-www-form-urlencoded') {
  const bytes = new TextEncoder().encode(body)
  let reads = 0
  return {
    request: {
      headers: new Headers({'content-type': contentType}),
      body: {
        getReader: () => ({
          read: async () => {
            reads += 1
            return reads === 1 ? {done: false, value: bytes} : {done: true, value: undefined}
          },
          cancel: async () => {},
        }),
      },
    },
    reads: () => reads,
  }
}

async function loadPost() {
  const nextServerUrl = moduleUrl(`
export class NextResponse extends Response {
  constructor(body, init) {
    super(body, init)
    this.cookieCalls = []
    const calls = this.cookieCalls
    this.cookies = {set(name, value, options) { calls.push({name, value, options}) }}
  }
}
`)
  const payloadUrl = moduleUrl(`
export const state = {getPayloadCalls: 0, createCalls: [], createResult: {id: 7}, createError: null, duringCreate: null}
export function getPayload() {
  state.getPayloadCalls += 1
  return {
    create: async (args) => {
      state.createCalls.push(args)
      if (state.createError) throw state.createError
      if (state.duringCreate) state.duringCreate()
      return state.createResult
    },
  }
}
`)
  const route = await loadTs('../app/(landing)/courses/masa-banishima/screening/submit/route.ts', [
    ['next/server', nextServerUrl],
    ['payload', payloadUrl],
    ['@payload-config', moduleUrl(`export default {}`)],
    ['../../../../../../integrations/webhook-body', new URL('../integrations/webhook-body.ts', import.meta.url).href],
    ['../../../../../../landing/screening', new URL('../landing/screening.ts', import.meta.url).href],
    ['../../../../../../landing/screening-config', new URL('../landing/screening-config.ts', import.meta.url).href],
    ['../../../../../../landing/screening-token', new URL('../landing/screening-token.ts', import.meta.url).href],
    ['../../../../../../landing/site', new URL('../landing/site.ts', import.meta.url).href],
  ])
  return {POST: route.POST, payload: await import(payloadUrl)}
}

const clearedCookie = [{name: 'tds-screening', value: '', maxAge: 0}]
const cookieSummary = (response) => response.cookieCalls
  .map(({name, value, options}) => ({name, value, maxAge: options.maxAge}))

test('off, closed registration, bad config or missing secret stop before the body and create', async () => {
  const harness = await loadPost()
  const cases = [
    ['off', baseEnv, landingPath],
    ['closed registration', {...enabledEnv, REGISTRATION_OPEN: 'false'}, consentPath],
    ['missing config', {...enabledEnv, SCREENING_CONFIG_JSON: undefined}, screeningPath],
    ['invalid config', {...enabledEnv, SCREENING_CONFIG_JSON: '{'}, screeningPath],
    ['missing secret', {...enabledEnv, PAYLOAD_SECRET: undefined}, screeningPath],
  ]
  for (const [label, env, location] of cases) {
    await withEnv(env, async () => {
      harness.payload.state.getPayloadCalls = 0
      harness.payload.state.createCalls.length = 0
      const body = postRequest(validForm())
      const response = await harness.POST(body.request)
      assert.equal(response.status, 303, label)
      assert.equal(response.headers.get('location'), location, label)
      assert.equal(response.headers.get('cache-control'), 'no-store', label)
      assert.equal(body.reads(), 0, `${label}: body must stay unread`)
      assert.equal(harness.payload.state.getPayloadCalls, 0, label)
      assert.deepEqual(harness.payload.state.createCalls, [], label)
      assert.deepEqual(cookieSummary(response), label === 'closed registration' ? [] : clearedCookie, label)
    })
  }
})

test('invalid answers return the friendly error page without creating a record', async () => {
  const harness = await loadPost()
  const cases = [
    ['missing version', [['answer_q1', 'no'], ['answer_q2', 'no'], ['answer_q3', 'no']]],
    ['required answer missing', [['version', version], ['answer_q1', 'no'], ['answer_q2', 'no']]],
    ['invalid answer', [['version', version], ['answer_q1', 'maybe'], ['answer_q2', 'no'], ['answer_q3', 'no']]],
    ['duplicate answer', [['version', version], ['answer_q1', 'no'], ['answer_q1', 'yes'], ['answer_q2', 'no'], ['answer_q3', 'no']]],
    ['version mismatch', [['version', 'other-version'], ['answer_q1', 'no'], ['answer_q2', 'no'], ['answer_q3', 'no']]],
    ['oversize body', 'x'.repeat(64 * 1024 + 1)],
  ]
  for (const [label, entries] of cases) {
    await withEnv(enabledEnv, async () => {
      harness.payload.state.getPayloadCalls = 0
      harness.payload.state.createCalls.length = 0
      const body = postRequest(typeof entries === 'string' ? entries : formBody(entries))
      const response = await harness.POST(body.request)
      assert.equal(response.status, 303, label)
      assert.equal(response.headers.get('location'), `${screeningPath}?error=answers`, label)
      assert.ok(body.reads() > 0, `${label}: body was read`)
      assert.equal(harness.payload.state.getPayloadCalls, 0, label)
      assert.deepEqual(harness.payload.state.createCalls, [], label)
      assert.deepEqual(cookieSummary(response), clearedCookie, label)
    })
  }
})

test('valid answers persist exactly one outcome and issue the matching redirect', async () => {
  const harness = await loadPost()
  const cases = [
    ['passed', ['no', 'no', 'no'], consentPath],
    ['stopped', ['no', 'yes', 'no'], screeningStopPath],
  ]
  for (const [outcome, answers, location] of cases) {
    await withEnv(enabledEnv, async () => {
      harness.payload.state.createCalls.length = 0
      const response = await harness.POST(postRequest(formBody(answerEntries(answers))).request)
      assert.equal(response.status, 303, outcome)
      assert.equal(response.headers.get('location'), location, outcome)
      assert.deepEqual(harness.payload.state.createCalls, [{
        collection: 'course-screenings',
        overrideAccess: true,
        data: {outcome, wordingVersion: version, slug: 'masa-banishima'},
      }], outcome)
      assert.equal(response.cookieCalls.length, 1, outcome)
      const [{name, value, options}] = response.cookieCalls
      assert.equal(name, 'tds-screening')
      if (outcome === 'passed') {
        assert.deepEqual(options, {httpOnly: true, sameSite: 'lax', path: '/courses/masa-banishima', secure: false, maxAge: 7200})
        const payload = verifyScreeningToken(value, version, {env: {PAYLOAD_SECRET: secret}, now: now()})
        assert.ok(payload)
        assert.equal(payload.recordId, 7)
        assert.equal(payload.version, version)
      } else {
        assert.equal(value, '')
        assert.equal(options.maxAge, 0)
        assert.equal(verifyScreeningToken(value, version, {env: {PAYLOAD_SECRET: secret}, now: now()}), null)
      }
    })
  }
})

test('bounded multipart form submissions use the same answer validation', async () => {
  const harness = await loadPost()
  await withEnv(enabledEnv, async () => {
    const form = new FormData()
    for (const [name, value] of answerEntries()) form.append(name, value)
    const response = await harness.POST(new Request('http://local.invalid/screening/submit', {method: 'POST', body: form}))
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), consentPath)
    assert.equal(harness.payload.state.createCalls[0].data.outcome, 'passed')
  })
})

test('database or signing failures return unavailable without a pass', async () => {
  const harness = await loadPost()
  await withEnv(enabledEnv, async () => {
    harness.payload.state.createError = new Error('synthetic database error')
    let response = await harness.POST(postRequest(validForm()).request)
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), `${screeningPath}?error=unavailable`)
    assert.deepEqual(cookieSummary(response), clearedCookie)

    harness.payload.state.createError = null
    harness.payload.state.duringCreate = () => { delete process.env.PAYLOAD_SECRET }
    response = await harness.POST(postRequest(validForm()).request)
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), `${screeningPath}?error=unavailable`)
    assert.deepEqual(cookieSummary(response), clearedCookie)
  })
})

// Render the real pages and shell with TypeScript and react-dom/server. Only
// Next navigation and the browser-only theme/nav components are stubbed.
async function loadRender() {
  const ts = await import('typescript')
  const require = createRequire(import.meta.url)
  const reactUrl = pathToFileURL(require.resolve('react')).href
  const jsxRuntimeUrl = pathToFileURL(require.resolve('react/jsx-runtime')).href
  const reactDomServer = await import(pathToFileURL(require.resolve('react-dom/server')).href)
  const renderToStaticMarkup = reactDomServer.renderToStaticMarkup ?? reactDomServer.default.renderToStaticMarkup

  const stub = (name) => moduleUrl(`
import React from '${reactUrl}'
export const ${name} = () => React.createElement('div', {'data-stub': '${name}'})
`)
  const load = async (path, replacements) => {
    let source = read(path).replace(/from (['"])(?:\.\.\/)+offering\/grow-make-config\1/g, `from '${new URL('../offering/grow-make-config.ts',import.meta.url).href}'`).replace(/^import .*GenericScreening.*$/mg, 'const GenericScreening = () => {throw Error("unexpected migrated screening")}; const GenericScreeningStop = GenericScreening').replace(/^import .*genericScreeningPost.*$/mg, 'const genericScreeningPost = () => {throw Error("unexpected migrated screening")}').replace(/^import .*GenericConsent.*$/mg, 'const GenericConsent = () => {throw Error("unexpected migrated consent")}').replace(/^import .*genericConsentPost.*$/mg, 'const genericConsentPost = () => {throw Error("unexpected migrated checkout")}').replace(/^import \{legacyOffering\} from .*$/mg, 'const legacyOffering = async () => null').replace(/^import \{legacyCheckoutIsActive\} from .*$/m, 'const legacyCheckoutIsActive = async () => true')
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
      compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
    }).outputText
    const withRuntime = js.replace(/(['"])react\/jsx-runtime\1/g, `'${jsxRuntimeUrl}'`)
    assert.notEqual(withRuntime, js, 'transpiled JSX should import react/jsx-runtime')
    const url = moduleUrl(withRuntime)
    return {url, module: await import(url)}
  }

  const navigationUrl = moduleUrl(`
export const calls = []
export function redirect(path) {
  calls.push(path)
  const error = new Error('NEXT_REDIRECT')
  error.path = path
  throw error
}
`)
  const siteUrl = new URL('../landing/site.ts', import.meta.url).href
  const authUrl = new URL('../app/(learner)/_components/auth-notices.ts', import.meta.url).href
  const shell = await load('../app/(landing)/courses/masa-banishima/screening/_components/screening-shell.tsx', [
    ['../../../../../(learner)/_components/auth-notices', authUrl],
    ['../../../../../../landing/site', siteUrl],
  ])
  const screening = await load('../app/(landing)/courses/masa-banishima/screening/page.tsx', [
    ['next/navigation', navigationUrl],
    ['../../../../../landing/site', siteUrl],
    ['./_components/screening-shell', shell.url],
  ])
  const stop = await load('../app/(landing)/courses/masa-banishima/screening/stop/page.tsx', [
    ['next/navigation', navigationUrl],
    ['../../../../../(learner)/_components/auth-notices', authUrl],
    ['../../../../../../landing/site', siteUrl],
    ['../_components/screening-shell', shell.url],
  ])
  const landing = await load('../app/(landing)/courses/masa-banishima/body.tsx', [
    ['./_components/experience', stub('LandingExperience')],
    ['./_components/LandingNav', stub('LandingNav')],
    ['./_components/Testimonials', moduleUrl("export const meetingTime = ''; export function Testimonials(){throw Error('short landing remains off')} export const ResearchLink = Testimonials")],
    ['../../../../landing/site', siteUrl],
  ])
  return {renderToStaticMarkup, screening: screening.module, stop: stop.module, landing: landing.module}
}

test('screening page renders accessible questions, draft banner and only known errors', async () => {
  const pages = await loadRender()
  await withEnv({...enabledEnv, SCREENING_CONFIG_JSON: JSON.stringify({...config, draft: true})}, async () => {
    const markup = pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({})}))
    assert.equal((markup.match(/<fieldset/g) ?? []).length, 3)
    for (const [index, question] of config.questions.entries()) {
      assert.ok(markup.includes(`<legend>${question.text}</legend>`))
      assert.ok(markup.includes(`name="answer_q${index + 1}" value="yes"`))
      assert.ok(markup.includes(`name="answer_q${index + 1}" value="no"`))
    }
    assert.equal((markup.match(/type="radio"[^>]*required/g) ?? []).length, 6)
    assert.ok(markup.includes(`name="version" value="${version}"`))
    assert.ok(markup.includes('טיוטה'))
  })
  await withEnv(enabledEnv, async () => {
    const markup = pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({})}))
    assert.equal(markup.includes('טיוטה'), false)
    for (const error of ['constructor', '__proto__', 'toString', 'unknown']) {
      const rendered = pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({error})}))
      assert.equal(rendered.includes(error), false, error)
      assert.equal(rendered.includes('role="alert"'), false, error)
    }
    for (const [error, message] of [['answers', 'לא הצלחנו לקרוא את התשובות'], ['unavailable', 'השאלון אינו זמין כרגע']]) {
      const rendered = pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({error})}))
      assert.ok(rendered.includes(message))
      assert.ok(rendered.includes('role="alert"'))
    }
  })
})

test('unavailable and stop pages render only contact and course links', async () => {
  const pages = await loadRender()
  for (const invalid of [{PAYLOAD_SECRET: undefined}, {SCREENING_CONFIG_JSON: undefined}, {SCREENING_CONFIG_JSON: '{'}]) {
    await withEnv({...enabledEnv, ...invalid}, async () => {
      const markup = pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({})}))
      assert.ok(markup.includes(`href="mailto:${helpEmail}"`))
      assert.ok(markup.includes(`href="${coursePageHref}"`))
      assert.doesNotMatch(markup, /<form|<fieldset|type="radio"/)
    })
  }
  await withEnv(enabledEnv, async () => {
    const markup = pages.renderToStaticMarkup(await pages.stop.default())
    assert.ok(markup.includes(config.stopTitle))
    assert.ok(markup.includes(config.stopBody))
    assert.ok(markup.includes(`href="mailto:${helpEmail}"`))
    assert.ok(markup.includes(`href="${coursePageHref}"`))
    assert.equal(markup.includes(`href="${consentPath}"`), false)
    assert.equal(markup.includes(`href="${consentPath}/submit"`), false)
    assert.doesNotMatch(markup, /<form|grow|meshulam|checkout|לתשלום/i)
  })
})

test('screening page redirects when off and shows closed registration copy first', async () => {
  const pages = await loadRender()
  await withEnv(baseEnv, async () => {
    let caught
    try {
      pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({})}))
    } catch (error) {
      caught = error
    }
    assert.equal(caught?.path, landingPath)
  })
  await withEnv({...enabledEnv, REGISTRATION_OPEN: 'false'}, async () => {
    const markup = pages.renderToStaticMarkup(await pages.screening.default({searchParams: Promise.resolve({})}))
    assert.ok(markup.includes('ההרשמה למחזור הבא תיפתח בקרוב'))
    assert.ok(markup.includes(`href="${landingPath}"`))
    assert.doesNotMatch(markup, /<form|type="radio|screening-intro/)
  })
})

test('landing CTAs follow both flags and keep the old off copy', async () => {
  const pages = await loadRender()
  await withEnv(baseEnv, async () => {
    const markup = pages.renderToStaticMarkup(pages.landing.JourneyBody({copy:journeySeedCopy}))
    assert.equal(markup.split(`href="${consentPath}"`).length - 1, 2)
    assert.equal(markup.includes(`href="${screeningPath}"`), false)
    assert.ok(markup.includes('ההרשמה פתוחה'))
    assert.ok(markup.includes('לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.'))
    assert.ok(markup.includes('360'))
  })
  await withEnv({...baseEnv, SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: JSON.stringify(config)}, async () => {
    const markup = pages.renderToStaticMarkup(pages.landing.JourneyBody({copy:journeySeedCopy}))
    assert.equal(markup.split(`href="${screeningPath}"`).length - 1, 2)
    assert.equal(markup.includes(`href="${consentPath}"`), false)
    assert.ok(markup.includes('שאלון התאמה'))
    assert.ok(markup.includes('אם ניתן להמשיך'))
  })
  for (const screeningSwitch of [undefined, 'true']) {
    await withEnv({...baseEnv, REGISTRATION_OPEN: 'false', SCREENING_ENABLED: screeningSwitch}, async () => {
      const markup = pages.renderToStaticMarkup(pages.landing.JourneyBody({copy:journeySeedCopy}))
      assert.equal(markup.includes('save-spot'), false)
      assert.equal(markup.includes('360'), false)
      assert.ok(markup.includes('ההרשמה למחזור הבא תיפתח בקרוב'))
      assert.ok(markup.includes('המועד החדש יפורסם בקרוב'))
    })
  }
})
