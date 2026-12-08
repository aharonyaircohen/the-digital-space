import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { handleAccountNameUpdate } from '../auth/account-name.ts'

const origin = 'https://app.example'
const learner = { id: 42, role: 'learner', disabled: false }

function fakePayload(options = {}) {
  // An explicit `undefined` user must stay undefined (the 401 regression);
  // only an absent option defaults to the fixture learner.
  const { serverURL = origin, updateImpl } = options
  const user = Object.hasOwn(options, 'user') ? options.user : learner
  const calls = []
  return {
    config: { serverURL },
    auth: async req => {
      calls.push({ kind: 'auth', origin: req.headers.get('origin') })
      return { user }
    },
    update: async args => {
      calls.push({ kind: 'update', args })
      if (updateImpl) await updateImpl(args)
      return { id: args.id }
    },
    calls,
    updates: () => calls.filter(call => call.kind === 'update'),
  }
}

function makeRequest(body, { originHeader = origin, method = 'POST', raw } = {}) {
  const headers = {}
  if (originHeader !== null) headers.Origin = originHeader
  if (raw !== undefined) headers['Content-Type'] = 'application/json'
  return new Request(`${origin}/account/name`, {
    method, headers,
    body: method === 'POST' ? (raw !== undefined ? raw : JSON.stringify(body)) : undefined,
  })
}

const goodBody = { name: 'שלום עולם' }
const noStore = response => assert.equal(response.headers.get('Cache-Control'), 'no-store')
const generic = async response => {
  const body = await response.json()
  assert.equal(typeof body.error, 'string')
  assert.ok(body.error.length > 0)
  assert.doesNotMatch(JSON.stringify(body), /שלום/)
  return body
}

test('a valid learner name is written only to the session user with overrideAccess', async () => {
  const payload = fakePayload()
  const response = await handleAccountNameUpdate(payload, makeRequest(goodBody))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  noStore(response)
  assert.equal(payload.updates().length, 1)
  assert.deepEqual(payload.updates()[0].args, {
    collection: 'users', id: 42, data: { name: 'שלום עולם' }, overrideAccess: true, depth: 0,
  })
  assert.equal(payload.calls[0].kind, 'auth')
})

test('the canonical trimmed value is what gets stored', async () => {
  const payload = fakePayload()
  const response = await handleAccountNameUpdate(payload, makeRequest({ name: '  Jean   Luc  ' }))
  assert.equal(response.status, 200)
  assert.equal(payload.updates()[0].args.data.name, 'Jean Luc')
})

test('origin falls back to the request URL when serverURL is absent, and must match exactly', async () => {
  const ok = fakePayload({ serverURL: '' })
  const response = await handleAccountNameUpdate(ok, makeRequest(goodBody))
  assert.equal(response.status, 200)

  const bad = fakePayload({ serverURL: '' })
  const refused = await handleAccountNameUpdate(bad, makeRequest(goodBody, { originHeader: 'https://evil.example' }))
  assert.equal(refused.status, 403)
  assert.equal(bad.updates().length, 0)
})

test('unauthenticated, disabled and admin sessions are refused before any update', async () => {
  for (const [user, status] of [
    [null, 401],
    [undefined, 401],
    [{ ...learner, disabled: true }, 403],
    [{ ...learner, role: 'admin' }, 403],
    [{ id: 7, role: 'admin', disabled: false }, 403],
  ]) {
    const payload = fakePayload({ user })
    const response = await handleAccountNameUpdate(payload, makeRequest(goodBody))
    assert.equal(response.status, status)
    assert.equal(payload.updates().length, 0)
    await generic(response)
  }
})

test('bad and missing CSRF Origin are refused before auth and before update', async () => {
  for (const originHeader of ['https://evil.example', '', null, origin + '/', origin.toUpperCase()]) {
    const payload = fakePayload()
    const response = await handleAccountNameUpdate(payload, makeRequest(goodBody, { originHeader }))
    assert.equal(response.status, 403)
    assert.equal(payload.calls.length, 0, 'CSRF check must happen before auth and update')
    await generic(response)
  }
})

test('unknown body fields are rejected: no email/id/role injection and no body spreading', async () => {
  const bodies = [
    { ...goodBody, email: 'other@example.com' },
    { ...goodBody, id: 999 },
    { ...goodBody, role: 'admin' },
    { ...goodBody, user: { id: 999 } },
    { name: 'שלום עולם', extra: null },
    {},
    [goodBody],
    null,
  ]
  for (const body of bodies) {
    const payload = fakePayload()
    const response = await handleAccountNameUpdate(payload, makeRequest(body))
    assert.equal(response.status, 400)
    assert.equal(payload.updates().length, 0)
    await generic(response)
  }
})

test('invalid JSON and invalid names never reach the update', async () => {
  const inputs = [
    makeRequest(undefined, { raw: '{not json' }),
    makeRequest({ name: '' }),
    makeRequest({ name: '   ' }),
    makeRequest({ name: 'א'.repeat(61) }),
    makeRequest({ name: '<b>שלום</b>' }),
    makeRequest({ name: 'שלום 😀' }),
    makeRequest({ name: 'Ⅳ' }),
    makeRequest({ name: 'A \u0301' }),
    makeRequest({ name: 'A\u0345' }),
    makeRequest({ name: 'Привет' }),
    makeRequest({ name: "׳שלום" }),
    makeRequest({ name: 'שלום\n' }),
    makeRequest({ name: 42 }),
  ]
  for (const request of inputs) {
    const payload = fakePayload()
    const response = await handleAccountNameUpdate(payload, request)
    assert.equal(response.status, 400)
    assert.equal(payload.updates().length, 0)
    noStore(response)
    const body = await response.json()
    assert.ok(typeof body.error === 'string' && body.error.length > 0)
  }
})

test('the endpoint never accepts extra HTTP methods', async () => {
  const payload = fakePayload()
  const response = await handleAccountNameUpdate(payload, makeRequest(undefined, { method: 'GET', originHeader: null }))
  assert.equal(response.status, 405)
  assert.equal(payload.calls.length, 0)
})

test('an update failure returns a generic error and is never retried', async () => {
  const secret = 'database-password-must-not-leak'
  const payload = fakePayload({ updateImpl: async () => { throw new Error(secret) } })
  const response = await handleAccountNameUpdate(payload, makeRequest(goodBody))
  assert.equal(response.status, 500)
  const body = await response.json()
  assert.equal(Object.keys(body).join(','), 'error')
  assert.doesNotMatch(body.error, /database-password|stack|password-must/iu)
  assert.equal(payload.updates().length, 1)
  noStore(response)
})

test('auth and update seams are executable with fakes instead of regexes', async () => {
  const seen = []
  const payload = fakePayload()
  const response = await handleAccountNameUpdate(payload, makeRequest(goodBody), {
    auth: async (p, headers) => {
      seen.push(['auth', p === payload, headers.get('origin')])
      return { user: { id: 777, role: 'learner', disabled: false } }
    },
    update: async (p, args) => {
      seen.push(['update', p === payload, args])
      return { ok: true }
    },
  })
  assert.equal(response.status, 200)
  assert.equal(payload.calls.length, 0, 'the seams replace the payload methods entirely')
  assert.equal(seen[0][0], 'auth')
  assert.equal(seen[0][1], true)
  assert.equal(seen[0][2], origin)
  assert.deepEqual(seen[1][2], {
    collection: 'users', id: 777, data: { name: 'שלום עולם' }, overrideAccess: true, depth: 0,
  })
})

test('payload auth/update prototype methods keep their receiver on a real save', async () => {
  // Payload's real methods use `this`; detaching them into a bare function
  // variable used to produce a 500 on every actual save.
  const calls = []
  const payload = {
    config: { serverURL: origin },
    async auth(req) {
      assert.equal(this, payload, 'auth must be invoked on the payload instance')
      calls.push({ kind: 'auth', origin: req.headers.get('origin') })
      return { user: learner }
    },
    async update(args) {
      assert.equal(this, payload, 'update must be invoked on the payload instance')
      calls.push({ kind: 'update', args })
      return { id: args.id }
    },
  }
  const response = await handleAccountNameUpdate(payload, makeRequest(goodBody))
  assert.equal(response.status, 200)
  assert.deepEqual(calls.map(call => call.kind), ['auth', 'update'])
  assert.deepEqual(calls[1].args, {
    collection: 'users', id: 42, data: { name: 'שלום עולם' }, overrideAccess: true, depth: 0,
  })
})

test('a throwing auth seam yields 401 with no update attempt', async () => {
  const payload = fakePayload()
  const response = await handleAccountNameUpdate(payload, makeRequest(goodBody), {
    auth: async () => { throw new Error('session secret must not leak') },
  })
  assert.equal(response.status, 401)
  const body = await response.json()
  assert.doesNotMatch(body.error, /secret|session/i)
  assert.equal(payload.calls.length, 0)
})

test('the route only wires getPayload to the dedicated handler', () => {
  const route = readFileSync(new URL('../app/account/name/route.ts', import.meta.url), 'utf8')
  assert.match(route, /import config from '@payload-config'/)
  assert.match(route, /import \{ getPayload \} from 'payload'/)
  assert.match(route, /import \{ handleAccountNameUpdate \} from '.*auth\/account-name'/)
  assert.match(route, /export const runtime = 'nodejs'/)
  assert.match(route, /export async function POST\(request: Request\)/)
  assert.match(route, /const payload = await getPayload\(\{ config \}\)/)
  assert.match(route, /handleAccountNameUpdate\(payload, request\)/)
  assert.doesNotMatch(route, /payload\.update/)
  assert.doesNotMatch(route, /request\.json/)
  assert.doesNotMatch(route, /\.\.\.body/)
})

test('users collection update access remains admin-only and the name field keeps its admin maxLength', () => {
  const collections = readFileSync(new URL('../collections/index.ts', import.meta.url), 'utf8')
  const start = collections.indexOf("slug: 'users'")
  const end = collections.indexOf("slug: 'courses'", start)
  assert.ok(start >= 0 && end > start)
  const block = collections.slice(start, end)
  assert.match(block, /update:\s*admin/)
  assert.match(block, /name: 'name', type: 'text'.*maxLength: 120/)
  assert.doesNotMatch(block, /update: \(req\)/)
})
