import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {resolveLearnerIdentity} from '../auth/learner-identity.ts'
import {learnerReturn} from '../auth/google-config.ts'
import {buildGoogleHandlers} from '../auth/google-handlers.ts'

const consent = '/courses/masa-banishima/consent'
const identity = {sub: 'fresh-sub', email: 'fresh@example.invalid', email_verified: true}
function records(rows = []) {
  let creates = 0
  return {
    rows, creates: () => creates,
    async bySubject(sub) { return rows.find(row => row.google_subject === sub) },
    async byEmail(email) { return rows.filter(row => row.email === email) },
    async create(email) {
      creates++
      rows.push({id: rows.length + 1, email, role: 'learner', disabled: false, google_subject: null})
      return rows.at(-1).id
    },
    async bind(id, sub) { rows.find(row => row.id === id).google_subject = sub },
  }
}

test('open registration creates one ordinary learner; repeated subject never creates again', async () => {
  const db = records()
  assert.deepEqual(await resolveLearnerIdentity(identity, db, true), {id: 1})
  assert.deepEqual(await resolveLearnerIdentity(identity, db, true), {id: 1})
  assert.equal(db.creates(), 1)
})

test('closed registration, invalid claims and unsafe existing identities never provision', async () => {
  for (const [claims, rows, open, reason] of [
    [{}, [], false, 'unknown_email'],
    [{email_verified: false}, [], true, 'unverified'],
    [{sub: ''}, [], true, 'unverified'],
    [{email: 'bad'}, [], true, 'unknown_email'],
    [{email: 'a'.repeat(250) + '@example.invalid'}, [], true, 'unknown_email'],
    [{}, [{id: 1, email: identity.email, role: 'admin', disabled: false, google_subject: null}], true, 'inactive_or_admin'],
    [{}, [{id: 1, email: identity.email, role: 'learner', disabled: true, google_subject: null}], true, 'inactive_or_admin'],
    [{}, [{id: 1, email: identity.email, role: 'learner', disabled: false, google_subject: 'rival'}], true, 'already_bound'],
    [{}, [1, 2].map(id => ({id, email: identity.email})), true, 'unknown_email'],
  ]) {
    const db = records(rows)
    assert.deepEqual(await resolveLearnerIdentity({...identity, ...claims}, db, open), {reason})
    assert.equal(db.creates(), 0)
  }
})

test('only the exact consent return path is accepted', () => {
  assert.equal(learnerReturn(consent), consent)
  for (const path of [consent + '/', consent + '?x=1', consent + '#x', consent + '\n',
    '//example.invalid' + consent, 'https://example.invalid' + consent, consent.replace('/consent', '/%63onsent')]) {
    assert.equal(learnerReturn(path), '/learn')
  }
})

for (const [entry, next] of [['login-first', '/learn'], ['course-first', consent]]) {
  test(entry + ': callback resolves an actual fresh identity and returns registration without course access', async t => {
    const prior = process.env.REGISTRATION_OPEN
    process.env.REGISTRATION_OPEN = 'true'
    t.after(() => prior === undefined ? delete process.env.REGISTRATION_OPEN : process.env.REGISTRATION_OPEN = prior)
    const db = records()
    const origin = 'https://example.invalid'
    let pending, nonce
    const handlers = buildGoogleHandlers({
      config: () => ({origin, clientID: 'fixture', clientSecret: 'synthetic-fixture'}),
      audit() {}, exchange: async () => 'synthetic-token',
      verify: async () => ({...identity, aud: 'fixture', nonce}),
      store: async () => ({
        createAttempt: async (browser, state, target) => { pending = {browser, state, next: target, previousHash: null} },
        consumeAttempt: async (browser, state) => {
          if (pending?.browser !== browser || pending.state !== state) return null
          const result = pending; pending = null; return result
        },
        signIn: async claims => {
          const result = await resolveLearnerIdentity(claims, db, true)
          return 'reason' in result ? result : {...result, session: 'synthetic-session'}
        },
        canReadAnyCourse: async () => false,
        canReadCourse: async () => { assert.fail('registration must never be treated as a protected course') },
      }),
    })
    const start = await handlers.attempt(new Request(origin + '/auth/google/attempt?' + new URLSearchParams({next}), {method: 'POST', headers: {origin}}))
    const oauth = new URL(start.headers.get('location'))
    nonce = oauth.searchParams.get('nonce')
    const callback = await handlers.callback(new Request(origin + '/auth/google/callback?' + new URLSearchParams({state: oauth.searchParams.get('state'), code: 'fixture'}), {
      headers: {cookie: start.headers.getSetCookie()[0].split(';')[0]},
    }))
    assert.equal(callback.headers.get('location'), origin + consent)
    assert.equal(db.creates(), 1)
    assert.ok(callback.headers.getSetCookie().some(c => c.startsWith('__Host-tds-google-session=synthetic-session;')))
  })
}

test('course registration wiring preserves closed guard and prefills authenticated email', () => {
  const page = readFileSync(new URL('../app/(landing)/courses/masa-banishima/consent/page.tsx', import.meta.url), 'utf8')
  assert.ok(page.indexOf('if (!isRegistrationOpen())') < page.indexOf('if (googleConfig())'))
  assert.match(page, /next: googleRegistrationPath/)
  assert.match(page, /user.role !== 'learner'/)
  assert.match(page, /defaultValue=\{learnerEmail\}/)
})
