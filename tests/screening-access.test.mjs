import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {signScreeningToken, screeningTokenTtlSeconds} from '../landing/screening-token.ts'
import {verifyScreeningAccess} from '../landing/screening-access.ts'
import {safetyWording, safetyWordingVersion} from '../landing/site.ts'
import {marketingOptInVersion, marketingOptInWording} from '../landing/marketing-opt-in.ts'

// Synthetic config, secret, rows and requests only. No real learner or course data.
const NOW = 1800000000
const version = 'synthetic-v1'
const secretEnv = {PAYLOAD_SECRET: 'synthetic-payload-secret-for-tests-only'}
const config = {
  version,
  draft: false,
  intro: 'פתיחה סינתטית לבדיקה בלבד.',
  questions: [{id: 'q1', text: 'שאלת בדיקה 1'}],
  stopTitle: 'כותרת עצירה סינתטית',
  stopBody: 'גוף עצירה סינתטי לבדיקה בלבד.',
}
const enabledEnv = {
  ...secretEnv,
  SCREENING_ENABLED: 'true',
  SCREENING_CONFIG_JSON: JSON.stringify(config),
}
const token = signScreeningToken({recordId: 42, version}, {env: secretEnv, now: NOW})
const expiredToken = signScreeningToken(
  {recordId: 42, version},
  {env: secretEnv, now: NOW - screeningTokenTtlSeconds},
)
const otherVersionToken = signScreeningToken(
  {recordId: 42, version: 'other-version'},
  {env: secretEnv, now: NOW},
)
const passedRow = {id: 42, outcome: 'passed', wordingVersion: version, slug: 'masa-banishima'}
const cookie = (value = token) => ({headers: new Headers(value ? {cookie: `tds-screening=${value}`} : {})})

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
  let source = read(path).replace(/^import \{legacyCheckoutIsActive\} from .*$/m, 'const legacyCheckoutIsActive = async () => true')
  for (const [specifier, url] of replacements) source = replaceSpecifier(source, specifier, url)
  const js = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText
  return import(moduleUrl(js))
}

function setEnv(t, values) {
  const previous = new Map()
  for (const [name, value] of Object.entries(values)) {
    previous.set(name, process.env[name])
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
}

test('screening access fails closed before the database for off, bad config, secret or token', async () => {
  let calls = 0
  const findByID = async () => {
    calls += 1
    return passedRow
  }
  const cases = [
    ['off', {}, token],
    ['missing config', {SCREENING_ENABLED: 'true', ...secretEnv}, token],
    ['bad config', {SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: '{', ...secretEnv}, token],
    ['missing secret', {SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: JSON.stringify(config)}, token],
    ['missing token', enabledEnv, ''],
    ['malformed token', enabledEnv, 'abc.def'],
    ['expired token', enabledEnv, expiredToken],
    ['version mismatch', enabledEnv, otherVersionToken],
  ]
  for (const [label, env, value] of cases) {
    assert.equal(await verifyScreeningAccess(cookie(value), {env, now: NOW, findByID}), null, label)
  }
  assert.equal(calls, 0)
})

test('screening access fails closed on missing, mismatched or errored rows', async () => {
  const rows = [
    ['missing row', async () => null],
    ['stopped row', async () => ({...passedRow, outcome: 'stopped'})],
    ['wrong version', async () => ({...passedRow, wordingVersion: 'other-version'})],
    ['wrong slug', async () => ({...passedRow, slug: 'other-course'})],
    ['database error', async () => { throw new Error('synthetic database error') }],
  ]
  for (const [label, findByID] of rows) {
    assert.equal(
      await verifyScreeningAccess(cookie(), {env: enabledEnv, now: NOW, findByID}),
      null,
      label,
    )
  }
})

test('screening access fails closed when lazy Payload initialization throws', async () => {
  const payloadUrl = moduleUrl(`
export const calls = []
export function getPayload() {
  calls.push('getPayload')
  throw new Error('synthetic payload init failure')
}
`)
  const access = await loadTs('../landing/screening-access.ts', [
    ['payload', payloadUrl],
    ['@payload-config', moduleUrl(`export default {}`)],
    ['./screening-config.ts', new URL('../landing/screening-config.ts', import.meta.url).href],
    ['./screening-token.ts', new URL('../landing/screening-token.ts', import.meta.url).href],
    ['./screening.ts', new URL('../landing/screening.ts', import.meta.url).href],
  ])
  const payload = await import(payloadUrl)
  assert.equal(await access.verifyScreeningAccess(cookie(), {env: enabledEnv, now: NOW}), null)
  assert.deepEqual(payload.calls, ['getPayload'])
})

test('screening access returns the verified payload after the stored passed row', async () => {
  const calls = []
  const payload = await verifyScreeningAccess(cookie(), {
    env: enabledEnv,
    now: NOW,
    findByID: async (args) => {
      calls.push(args)
      return passedRow
    },
  })
  assert.deepEqual(payload, {recordId: 42, version, issuedAt: NOW})
  assert.deepEqual(calls, [{
    collection: 'course-screenings',
    id: 42,
    overrideAccess: true,
    depth: 0,
  }])

  const fromCookies = await verifyScreeningAccess(
    {cookies: {get: (name) => name === 'tds-screening' ? {value: token} : undefined}},
    {env: enabledEnv, now: NOW, findByID: async () => passedRow},
  )
  assert.deepEqual(fromCookies, payload)
})

async function loadProxy() {
  const accessUrl = moduleUrl(`
export const calls = []
let result = null
export function setResult(value) { result = value }
export async function verifyScreeningAccess(request) { calls.push(request); return result }
`)
  const nextServerUrl = moduleUrl(`
export class NextResponse extends Response {
  static next(init) { return new NextResponse(null, {status: 200, headers: init?.request?.headers}) }
  static redirect(url, status = 307) { return new NextResponse(null, {status, headers: {location: String(url)}}) }
}
`)
  const proxy = await loadTs('../proxy.ts', [
    ['next/server', nextServerUrl],
    ['./staging/environment', moduleUrl(`export function appEnvironment() { return 'local' }`)],
    ['./ops/log', moduleUrl(`export function opsLog() {}`)],
    ['./staging/canonical-redirect', moduleUrl(`export function canonicalRedirect() { return null }`)],
    ['./staging/legacy-course-redirect', new URL('../staging/legacy-course-redirect.ts', import.meta.url).href],
    ['./landing/site', new URL('../landing/site.ts', import.meta.url).href],
    ['./landing/screening-config', new URL('../landing/screening-config.ts', import.meta.url).href],
    ['./landing/screening-access', accessUrl],
  ])
  return {proxy: proxy.proxy, access: await import(accessUrl)}
}

const proxyRequest = (path, method = 'GET') => ({
  method,
  nextUrl: new URL('http://local.invalid' + path),
  headers: new Headers(),
})

test('proxy gates only enabled consent GET/HEAD, with registration-closed priority', async (t) => {
  setEnv(t, {REGISTRATION_OPEN: undefined, SCREENING_ENABLED: undefined})
  let harness = await loadProxy()
  let response = await harness.proxy(proxyRequest('/courses/masa-banishima/consent'))
  assert.equal(response.status, 200)
  assert.equal(harness.access.calls.length, 0, 'off must not even import the helper branch')

  setEnv(t, {SCREENING_ENABLED: 'true'})
  harness = await loadProxy()
  for (const method of ['GET', 'HEAD']) {
    harness.access.setResult(null)
    response = await harness.proxy(proxyRequest('/courses/masa-banishima/consent', method))
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), 'http://local.invalid/courses/masa-banishima/screening')
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
  assert.equal(harness.access.calls.length, 2)

  harness.access.setResult({recordId: 42, version, issuedAt: NOW})
  response = await harness.proxy(proxyRequest('/courses/masa-banishima/consent'))
  assert.equal(response.status, 200)

  harness.access.setResult(null)
  response = await harness.proxy(proxyRequest('/courses/masa-banishima/consent', 'POST'))
  assert.equal(response.status, 200)
  response = await harness.proxy(proxyRequest('/courses/masa-banishima'))
  assert.equal(response.status, 200)
  assert.equal(harness.access.calls.length, 3, 'only consent GET/HEAD may invoke screening')

  setEnv(t, {REGISTRATION_OPEN: 'false'})
  harness = await loadProxy()
  harness.access.setResult(null)
  response = await harness.proxy(proxyRequest('/courses/masa-banishima/consent'))
  assert.equal(response.status, 200)
  assert.equal(harness.access.calls.length, 0, 'registration closed keeps priority')
})

async function loadPost(t, {env = {}, row = passedRow, error = false, parsed} = {}) {
  setEnv(t, {
    REGISTRATION_OPEN: 'true',
    SCREENING_ENABLED: Object.keys(env).length ? 'true' : undefined,
  })
  const helperUrl = new URL('../landing/screening-access.ts', import.meta.url).href
  const accessUrl = moduleUrl(`
import {verifyScreeningAccess as verify} from '${helperUrl}'
const env = ${JSON.stringify(env)}
const now = ${NOW}
export const state = {row: ${JSON.stringify(row)}, error: ${error}, calls: [], verifyCalls: []}
const findByID = async (args) => {
  state.calls.push(args)
  if (state.error) throw new Error('synthetic database error')
  return state.row
}
export function verifyScreeningAccess(request) {
  state.verifyCalls.push(request)
  return verify(request, {env, now, findByID})
}
`)
  const payloadUrl = moduleUrl(`
export const calls = []
export function getPayload() { calls.push('getPayload'); return {db: {pool: {synthetic: true}}} }
`)
  const consentUrl = moduleUrl(`
export const calls = []
export function parseConsentForm(data) { calls.push(['parseConsentForm', data]); return ${JSON.stringify(parsed)} }
export function recordConsentAndPaymentUrl(...args) {
  calls.push(['recordConsentAndPaymentUrl', ...args])
  return {ok: true, payUrl: 'https://example.invalid/pay'}
}
`)
  const redeemUrl = moduleUrl(`
export const calls = []
export function redeemFullDiscountCoupon(...args) {
  calls.push(['redeemFullDiscountCoupon', ...args])
  return {ok: true, welcomeUrl: '/courses/masa-banishima/welcome'}
}
`)
  const route = await loadTs('../app/(landing)/courses/masa-banishima/consent/submit/route.ts', [
    ['payload', payloadUrl],
    ['@payload-config', moduleUrl(`export default {}`)],
    ['../../../../../../landing/consent', consentUrl],
    ['../../../../../../landing/coupon-errors', new URL('../landing/coupon-errors.ts', import.meta.url).href],
    ['../../../../../../landing/redeem', redeemUrl],
    ['../../../../../../landing/site', new URL('../landing/site.ts', import.meta.url).href],
    ['../../../../../../landing/screening-config', new URL('../landing/screening-config.ts', import.meta.url).href],
    ['../../../../../../landing/screening-access', accessUrl],
  ])
  return {
    POST: route.POST,
    access: await import(accessUrl),
    payload: await import(payloadUrl),
    consent: await import(consentUrl),
    redeem: await import(redeemUrl),
  }
}

function postRequest(value = token, body) {
  let reads = 0
  return {
    request: {
      headers: new Headers(value ? {cookie: `tds-screening=${value}`} : {}),
      formData: async () => {
        reads += 1
        if (!body) throw new Error('request body must not be read')
        return body
      },
    },
    reads: () => reads,
  }
}

const fields = {
  firstName: 'דנה',
  lastName: 'בדיקה',
  email: 'dana@example.invalid',
  phone: null,
  scholarshipCode: null,
  marketingOptIn: false,
}

test('POST is gated by screening before the body is read, while off stays unchanged', async (t) => {
  let harness = await loadPost(t, {env: {}, parsed: {ok: true, value: fields}})
  let request = postRequest(token, new FormData())
  let response = await harness.POST(request.request)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), 'https://example.invalid/pay')
  assert.equal(request.reads(), 1)
  assert.equal(harness.access.state.verifyCalls.length, 0)
  assert.deepEqual(
    harness.consent.calls.filter(([name]) => name === 'recordConsentAndPaymentUrl'),
    [['recordConsentAndPaymentUrl', fields]],
  )

  const failures = [
    ['missing config', {env: {...secretEnv}, value: token, row: passedRow}],
    ['bad config', {env: {SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: '{', ...secretEnv}, value: token, row: passedRow}],
    ['missing secret', {env: {SCREENING_ENABLED: 'true', SCREENING_CONFIG_JSON: JSON.stringify(config)}, value: token, row: passedRow}],
    ['missing token', {env: enabledEnv, value: '', row: passedRow}],
    ['invalid token', {env: enabledEnv, value: 'abc.def', row: passedRow}],
    ['expired token', {env: enabledEnv, value: expiredToken, row: passedRow}],
    ['version mismatch', {env: enabledEnv, value: otherVersionToken, row: passedRow}],
    ['stopped row', {env: enabledEnv, value: token, row: {...passedRow, outcome: 'stopped'}}],
    ['missing row', {env: enabledEnv, value: token, row: null}],
    ['database error', {env: enabledEnv, value: token, row: passedRow, error: true}],
  ]
  for (const [label, options] of failures) {
    harness = await loadPost(t, {...options, parsed: {ok: true, value: fields}})
    request = postRequest(options.value)
    response = await harness.POST(request.request)
    assert.equal(response.status, 303, label)
    assert.equal(response.headers.get('location'), '/courses/masa-banishima/screening', label)
    assert.equal(response.headers.get('cache-control'), 'no-store', label)
    assert.equal(request.reads(), 0, `${label}: body must stay unread`)
    assert.deepEqual(harness.consent.calls, [], label)
    assert.deepEqual(harness.redeem.calls, [], label)
    assert.deepEqual(harness.payload.calls, [], label)
  }
})

test('registration closed keeps priority over screening in POST', async (t) => {
  const harness = await loadPost(t, {env: enabledEnv, row: passedRow, parsed: {ok: true, value: fields}})
  setEnv(t, {REGISTRATION_OPEN: 'false'})
  const request = postRequest()
  const response = await harness.POST(request.request)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/courses/masa-banishima/consent')
  assert.equal(request.reads(), 0)
  assert.equal(harness.access.state.verifyCalls.length, 0)
})

test('a valid pass propagates its record id to payment consent and coupon consent', async (t) => {
  let harness = await loadPost(t, {env: enabledEnv, row: passedRow, parsed: {ok: true, value: fields}})
  let request = postRequest(token, new FormData())
  let response = await harness.POST(request.request)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), 'https://example.invalid/pay')
  assert.deepEqual(
    harness.consent.calls.filter(([name]) => name === 'recordConsentAndPaymentUrl'),
    [['recordConsentAndPaymentUrl', fields, 42]],
  )

  const couponFields = {...fields, scholarshipCode: 'FULL-1'}
  harness = await loadPost(t, {env: enabledEnv, row: passedRow, parsed: {ok: true, value: couponFields}})
  request = postRequest(token, new FormData())
  response = await harness.POST(request.request)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/courses/masa-banishima/welcome')
  assert.equal(harness.redeem.calls.length, 1)
  const [, couponArgs, headers, pool, now, screeningId] = harness.redeem.calls[0]
  assert.deepEqual(couponArgs, couponFields)
  assert.ok(headers instanceof Headers)
  assert.deepEqual(pool, {synthetic: true})
  assert.equal(now, undefined)
  assert.equal(screeningId, 42)
})

async function loadConsent() {
  const payloadUrl = moduleUrl(`
export const calls = []
export function getPayload() {
  return {
    find: async (args) => { calls.push(['find', args]); return {docs: [{id: 7, growPageUrl: 'https://example.invalid/pay'}]} },
    create: async (args) => { calls.push(['create', args]); return {id: 1} },
  }
}
`)
  const consent = await loadTs('../landing/consent.ts', [
    ['@payload-config', moduleUrl(`export default {}`)],
    ['payload', payloadUrl],
    ['./consent-parse', moduleUrl(`export function parseConsentForm() { return {ok: false} }`)],
    ['./marketing-opt-in', new URL('../landing/marketing-opt-in.ts', import.meta.url).href],
    ['./site', new URL('../landing/site.ts', import.meta.url).href],
  ])
  return {consent, payload: await import(payloadUrl)}
}

test('consent create data gains only the screening relationship when linked', async () => {
  const {consent, payload} = await loadConsent()
  const expected = {
    firstName: fields.firstName,
    lastName: fields.lastName,
    email: fields.email,
    phone: fields.phone,
    course: 7,
    slug: 'masa-banishima',
    wordingVersion: safetyWordingVersion,
    wording: safetyWording,
    marketingOptIn: fields.marketingOptIn,
    marketingWordingVersion: marketingOptInVersion,
    marketingWording: marketingOptInWording,
  }

  await consent.recordConsentAndPaymentUrl(fields)
  assert.deepEqual(payload.calls[1][1].data, expected)
  assert.equal('screening' in payload.calls[1][1].data, false)

  payload.calls.length = 0
  await consent.recordConsentAndPaymentUrl(fields, 42)
  assert.deepEqual(payload.calls[1][1].data, {...expected, screening: 42})
})

async function loadRedeem() {
  const redeem = await loadTs('../landing/redeem.ts', [
    ['../database/transaction.ts', moduleUrl(`export async function inTransaction(pool, work) { return work(pool.db) }`)],
    ['../students/enroll.ts', moduleUrl(`
export class StudentInputError extends Error {}
export function createEnrollStudent() { throw new Error('unexpected enrollment') }
`)],
    ['../students/postgres.ts', moduleUrl(`
export function studentRepository() {
  return {findByEmail: async () => null, enrollmentIds: async () => []}
}
`)],
    ['./site.ts', new URL('../landing/site.ts', import.meta.url).href],
    ['./marketing-opt-in.ts', new URL('../landing/marketing-opt-in.ts', import.meta.url).href],
    ['./coupon-code.ts', new URL('../landing/coupon-code.ts', import.meta.url).href],
    ['./coupon-errors.ts', new URL('../landing/coupon-errors.ts', import.meta.url).href],
    ['./coupon-rate.ts', moduleUrl(`
export function clientIpFromHeaders() { return '127.0.0.1' }
export async function lockCouponGuessKeys() {}
export async function countRecentGuesses() { return 0 }
export function isGuessLimited() { return false }
export async function recordCouponGuess() {}
`)],
  ])
  return redeem
}

function couponPool() {
  const inserts = []
  const db = {
    query: async (sql, params) => {
      if (sql.includes('INSERT INTO course_consents')) {
        inserts.push({sql, params})
        return {rows: []}
      }
      if (sql.includes('FROM courses WHERE slug')) return {rows: [{id: 7}]}
      if (sql.includes('FROM coupons')) {
        return {rows: [{id: 3, course_id: 7, code: 'FULL-1', max_uses: 5, uses: 0, active: true, expires_at: null}]}
      }
      if (sql.includes('FROM coupon_redemptions')) return {rows: [{id: 9}]}
      throw new Error('unexpected synthetic SQL')
    },
  }
  return {pool: {db}, inserts}
}

test('coupon consent keeps the old SQL when unlinked and writes screening_id when linked', async () => {
  const redeem = await loadRedeem()
  const fieldsWithCoupon = {...fields, scholarshipCode: 'FULL-1'}
  const now = () => new Date('2026-01-01T00:00:00.000Z')
  const oldArgs = [
    fields.firstName, fields.lastName, fields.email, fields.phone, 7,
    'masa-banishima', safetyWordingVersion, safetyWording,
    fields.marketingOptIn, marketingOptInVersion, marketingOptInWording,
  ]

  const unlinked = couponPool()
  assert.equal((await redeem.redeemFullDiscountCoupon(fieldsWithCoupon, new Headers(), unlinked.pool, now)).ok, true)
  assert.equal(unlinked.inserts.length, 1)
  assert.doesNotMatch(unlinked.inserts[0].sql, /screening_id/)
  assert.deepEqual(unlinked.inserts[0].params, oldArgs)

  const linked = couponPool()
  assert.equal((await redeem.redeemFullDiscountCoupon(fieldsWithCoupon, new Headers(), linked.pool, now, 42)).ok, true)
  assert.equal(linked.inserts.length, 1)
  assert.match(linked.inserts[0].sql, /screening_id/)
  assert.deepEqual(linked.inserts[0].params, [...oldArgs, 42])
})

async function loadGrow() {
  return loadTs('../grow/collection.ts', [
    ['../integrations/collections', moduleUrl(`export const integrationAccess = () => true`)],
    ['../landing/payment-consent', moduleUrl(`
export function consentInputFromPaymentData() {}
export function getPaymentConsentBatcher() {}
`)],
    ['../landing/screening-config', new URL('../landing/screening-config.ts', import.meta.url).href],
    ['../landing/screening', new URL('../landing/screening.ts', import.meta.url).href],
  ])
}

function growArgs({user = null, id, data = {}, findByID} = {}) {
  let calls = 0
  return {
    args: {
      req: {
        user,
        payload: {
          findByID: async (args) => {
            calls += 1
            if (!findByID) throw new Error('unexpected synthetic DB access')
            return findByID(args)
          },
        },
      },
      id,
      data,
    },
    calls: () => calls,
  }
}

test('growPageUrl read hides only masa-banishima from non-admins when screening is on', async (t) => {
  const grow = await loadGrow()
  const field = grow.growCourseFields.find((entry) => entry.name === 'growPageUrl')
  assert.equal(field.access.read, grow.growPageUrlRead)

  setEnv(t, {SCREENING_ENABLED: undefined})
  let harness = growArgs({id: 9, data: {growPageUrl: 'https://example.invalid/pay'}})
  assert.equal(await grow.growPageUrlRead(harness.args), true)
  assert.equal(harness.calls(), 0, 'off returns true without DB')

  setEnv(t, {SCREENING_ENABLED: 'true'})
  harness = growArgs({user: {role: 'admin'}, id: 9, data: {slug: 'masa-banishima'}})
  assert.equal(await grow.growPageUrlRead(harness.args), true)
  assert.equal(harness.calls(), 0)

  harness = growArgs({id: 9, data: {slug: 'masa-banishima'}})
  assert.equal(await grow.growPageUrlRead(harness.args), false)
  assert.equal(harness.calls(), 0)

  harness = growArgs({id: 9, data: {slug: 'other-course'}})
  assert.equal(await grow.growPageUrlRead(harness.args), true)
  assert.equal(harness.calls(), 0)
})

test('selected growPageUrl projection resolves slug by id or fails closed', async (t) => {
  const grow = await loadGrow()
  setEnv(t, {SCREENING_ENABLED: 'true'})

  let harness = growArgs({id: 9, data: {growPageUrl: 'https://example.invalid/pay'}, findByID: async () => ({slug: 'masa-banishima'})})
  assert.equal(await grow.growPageUrlRead(harness.args), false)
  assert.equal(harness.calls(), 1)

  harness = growArgs({id: 9, data: {growPageUrl: 'https://example.invalid/pay'}, findByID: async () => ({slug: 'other-course'})})
  assert.equal(await grow.growPageUrlRead(harness.args), true)

  harness = growArgs({data: {growPageUrl: 'https://example.invalid/pay'}})
  assert.equal(await grow.growPageUrlRead(harness.args), false)
  assert.equal(harness.calls(), 0)

  for (const findByID of [async () => null, async () => ({slug: ''}), async () => { throw new Error('synthetic DB error') }]) {
    harness = growArgs({id: 9, data: {growPageUrl: 'https://example.invalid/pay'}, findByID})
    assert.equal(await grow.growPageUrlRead(harness.args), false)
  }
})
