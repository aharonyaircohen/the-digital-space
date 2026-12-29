import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {chronicDehydrationEntry as entry, chronicDehydrationOpenEnabled as enabled} from '../courses/chronic-dehydration-policy.ts'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'
import {chronicDehydrationNotice, chronicDehydrationNoticeTitle} from '../courses/chronic-dehydration-notice.ts'
import {readCatalogEntries} from '../site/catalog.ts'
import {homeCatalogEntries} from '../site/home.ts'
import {catalogMetadataSeed} from '../site/seed.ts'
import {learnerReturn} from '../auth/learner-return.ts'
import {buildGoogleHandlers} from '../auth/google-handlers.ts'
import {store} from '../auth/google-store.ts'
import {submitFreeEnrollment} from '../courses/free-enrollment.ts'

const origin = 'https://staging.example.invalid'
function staging(t) {
  const keys = ['APP_ENV', 'SERVER_URL', 'NEXT_PUBLIC_SERVER_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'REGISTRATION_OPEN']
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]))
  t.after(() => {for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }})
  Object.assign(process.env, {APP_ENV: 'staging', SERVER_URL: origin, GOOGLE_CLIENT_ID: 'fixture-client', GOOGLE_CLIENT_SECRET: 'fixture-secret', REGISTRATION_OPEN: 'false'})
  delete process.env.NEXT_PUBLIC_SERVER_URL
}

test('gate requires explicit release environment and consistent HTTPS origins', () => {
  for (const APP_ENV of [undefined, 'local', 'production', 'unknown']) assert.equal(enabled({APP_ENV, SERVER_URL: origin}), false)
  for (const SERVER_URL of [undefined, '', 'not-url', 'http://staging.example.invalid', 'https://gameofcreation.tech', 'https://www.gameofcreation.tech', 'https://gameofcreation.tech:8443', 'https://gameofcreation.tech.', 'https://www.gameofcreation.tech.', 'https://tdspace.onrender.com', 'https://user@staging.example.invalid', origin + '/extra']) assert.equal(enabled({APP_ENV: 'staging', SERVER_URL}), false)
  for (const host of ['gameofcreation.tech.', 'www.gameofcreation.tech.', 'nested.www.gameofcreation.tech.', 'gameofcreation.tech.:8443', 'tdspace.onrender.com']) {
    for (const key of ['SERVER_URL', 'NEXT_PUBLIC_SERVER_URL']) assert.equal(enabled({APP_ENV: 'staging', [key]: 'https://' + host}), false)
  }
  assert.equal(enabled({APP_ENV: 'staging', SERVER_URL: origin}), true)
  assert.equal(enabled({APP_ENV: 'staging', NEXT_PUBLIC_SERVER_URL: origin}), true)
  assert.equal(enabled({APP_ENV: 'staging', SERVER_URL: origin, NEXT_PUBLIC_SERVER_URL: 'https://gameofcreation.tech'}), false)
  const prod = {APP_ENV: 'production', SERVER_URL: 'https://gameofcreation.tech', NEXT_PUBLIC_SERVER_URL: 'https://gameofcreation.tech'}
  assert.equal(enabled(prod), true)
  for (const key of ['SERVER_URL', 'NEXT_PUBLIC_SERVER_URL']) for (const value of [undefined, '', 'http://gameofcreation.tech', 'https://other.example.invalid', 'https://gameofcreation.tech/path', 'https://user@gameofcreation.tech']) assert.equal(enabled({...prod,[key]:value}), false)
})

test('exact free intent only; destination tampering cannot request a free grant', () => {
  assert.equal(learnerReturn(entry), entry)
  for (const path of [entry + '/', entry + '?course=7', entry + '/extra', 'https://evil.example.invalid' + entry, '/' + entry, entry.replace('/enroll', '/%65nroll'), entry + '\r\n', entry.replace('/courses/', '/courses\\')]) assert.equal(learnerReturn(path), '/learn')
})

test('catalog and final home projection bypass old water copy and offering destination only on staging', async t => {
  staging(t)
  const water = {id: 7, slug: 'site-catalog-water', catalog: {...catalogMetadataSeed[1], description: 'CMS draft', href: '/water', display: 'comingSoon'}}
  const other = {id: 8, slug: 'unrelated', catalog: {...catalogMetadataSeed[1]}}
  const payload = {find: async () => ({docs: [water, other]})}
  for (const surface of ['courses', 'home']) {
    const entries = await readCatalogEntries(payload, surface)
    const final = surface === 'home' ? homeCatalogEntries(entries) : entries
    assert.equal(final[0].href, entry)
    assert.equal(final[0].title, copy['card.title'])
    assert.equal(final[0].body, copy['card.description'])
    assert.equal(final[0].formatLabel, copy['card.formatLabel'])
    assert.equal(final[0].statusLabel, copy['card.statusLabel'])
    assert.equal(final[0].linkLabel, copy['card.buttonLabel'])
    assert.equal(final[0].status, 'open')
    assert.equal(final[0].image, water.catalog.image)
    assert.equal(final[1].href, entry)
  }
  process.env.APP_ENV = 'production'
  const [legacy] = await readCatalogEntries(payload)
  assert.equal(legacy.href, '/water')
  assert.equal(legacy.status, 'upcoming')
  assert.equal(legacy.body, copy['card.description'])
})

test('entry GET is read-only and notice matches the supplied first lesson verbatim', () => {
  const source = readFileSync(new URL('../app/(landing)/courses/chronic-dehydration/enroll/page.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /enrollFreeCourse|submitFreeEnrollment|\.signIn\(/)
  assert.match(source, /method="post"/)
  assert.match(source, /sessions\.userID\(cookie, false\)/)
  const intro = readFileSync(new URL('../staging/content/chronic-dehydration-1/lessons/00-intro.md', import.meta.url), 'utf8')
  assert.equal(chronicDehydrationNoticeTitle, intro.split('\n\n')[1])
  assert.deepEqual(chronicDehydrationNotice.map(text => text.replace('התוכן בסדרה הזו','התוכן בקורס הזה')), intro.split('הבהרה חשובה\n\n')[1].split('\n\n# הקדמה')[0].split('\n\n'))
  assert.equal(Object.hasOwn(copy, 'source'), false)
  assert.equal(Object.hasOwn(copy, 'held'), false)
})

function flow({refusal, failExchange = false} = {}) {
  let attempt, nonce
  const intents = [], audits = []
  const handlers = buildGoogleHandlers({
    config: () => ({origin, clientID: 'fixture-client', clientSecret: 'fixture-secret'}),
    audit: result => audits.push(result),
    exchange: async () => {if (failExchange) throw new Error('fixture failure'); return 'token'},
    verify: async () => ({aud: 'fixture-client', sub: 'verified-sub', email: 'free@example.invalid', email_verified: true, nonce}),
    store: async () => ({
      createAttempt: async (browser, state, next) => {attempt = {browser, state, next}},
      consumeAttempt: async (browser, state) => {
        if (attempt?.browser !== browser || attempt?.state !== state) return null
        const result = {next: attempt.next, previousHash: null}; attempt = null; return result
      },
      signIn: async (identity, previous, intent) => {intents.push(intent); assert.equal(identity.email_verified, true); return refusal ? {reason: refusal} : {id: 98, session: 'session', courseId: 44}},
      canReadAnyCourse: async () => assert.fail('Free intent must bypass Masa routing'),
      canReadCourse: async () => assert.fail('Store grants only fixed target in its transaction'),
    }),
  })
  return {handlers, intents, audits, async start() {
    const start = await handlers.attempt(new Request(origin + '/auth/google/attempt?next=' + encodeURIComponent(entry), {method: 'POST', headers: {origin}}))
    const url = new URL(start.headers.get('location')); nonce = url.searchParams.get('nonce')
    return {state: url.searchParams.get('state'), cookie: start.headers.getSetCookie()[0].split(';')[0]}
  }, callback({state, cookie}, cancelled = false) {
    return handlers.callback(new Request(origin + '/auth/google/callback?' + new URLSearchParams({state, ...(cancelled ? {error: 'access_denied'} : {code: 'verified-code'}), next: '/courses/masa-banishima/consent', course: '7'}), {headers: {cookie}}))
  }}
}

test('verified free callback preserves stored intent, bypasses Masa and redirects to resolved course with registration closed', async t => {
  staging(t)
  const f = flow(), attempt = await f.start()
  const response = await f.callback(attempt)
  assert.equal(response.headers.get('location'), origin + '/learn/44')
  assert.deepEqual(f.intents, [entry])
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.ok(response.headers.getSetCookie().some(c => c.includes('session=session;')))
  assert.equal((await f.callback(attempt)).headers.get('location'), origin + '/login?notice=google_retry')
  assert.equal(f.intents.length, 1)
})

test('production verified free OAuth callback completes with both matching HTTPS origins', async t => {
  staging(t)
  Object.assign(process.env, {APP_ENV: 'production', NEXT_PUBLIC_SERVER_URL: origin})
  const f = flow(), attempt = await f.start(), response = await f.callback(attempt)
  assert.equal(response.headers.get('location'), origin + '/learn/44')
  assert.deepEqual(f.intents, [entry])
})

test('cancellation, revoked/denied identity and exchange failure return to entry with no Masa consent', async t => {
  staging(t)
  for (const options of [{cancelled: true}, {refusal: 'revoked'}, {refusal: 'unverified'}, {failExchange: true}]) {
    const f = flow(options), attempt = await f.start(), response = await f.callback(attempt, options.cancelled)
    assert.ok(response.headers.get('location').startsWith(origin + entry + '?notice='))
    assert.ok(!response.headers.getSetCookie().some(c => c.includes('session=')))
    if (options.cancelled || options.failExchange) assert.equal(f.intents.length, 0)
  }
})

test('incomplete production origin configuration denies free OAuth before store access', async t => {
  staging(t); process.env.APP_ENV = 'production'
  const f = flow()
  const response = await f.handlers.attempt(new Request(origin + '/auth/google/attempt?next=' + encodeURIComponent(entry), {method: 'POST', headers: {origin}}))
  assert.equal(response.status, 404)
  assert.deepEqual(f.intents, [])
})

test('authenticated enrollment rejects GET, foreign/missing/null origin and cross-site POST before DB access', async t => {
  staging(t)
  const fail = async () => assert.fail('rejected request must not open the store')
  for (const headers of [{}, {origin: 'null'}, {origin: 'https://foreign.example.invalid'}, {origin, 'sec-fetch-site': 'cross-site'}, {origin, 'content-type': 'application/json'}]) {
    assert.equal((await submitFreeEnrollment(new Request(origin + entry + '/submit', {method: 'POST', headers}), fail)).status, 403)
  }
  assert.equal((await submitFreeEnrollment(new Request(origin + entry + '/submit', {headers: {origin}}), fail)).status, 403)
  assert.equal((await flow().handlers.attempt(new Request(origin + '/auth/google/attempt', {headers: {origin}}))).status, 403)
  process.env.APP_ENV = 'production'
  assert.equal((await submitFreeEnrollment(new Request(origin + entry + '/submit', {method: 'POST', headers: {origin}}), fail)).status, 404)
})


test('entry session lookup only SELECTs; ordinary authentication still refreshes idle lifetime', async () => {
  const queries = []
  const sessions = store({db: {pool: {query: async (sql, values) => {
    queries.push({sql, values}); return {rows: [{user_id: 98}]}
  }}}})
  assert.equal(await sessions.userID('a'.repeat(43), false), 98)
  assert.match(queries[0].sql, /^SELECT session.user_id/)
  assert.doesNotMatch(queries[0].sql, /UPDATE|INSERT|DELETE/)
  assert.equal(queries[0].values.length, 2)
  assert.equal(await sessions.userID('a'.repeat(43)), 98)
  assert.match(queries[1].sql, /^UPDATE google_learner_sessions/)
  assert.equal(queries[1].values.length, 3)
})
