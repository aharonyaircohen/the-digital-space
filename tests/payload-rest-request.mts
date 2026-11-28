import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NextRequest } from 'next/server'
import { learnerPayloadRequest } from '../auth/payload-rest'
import { googleAdminAttemptCookie, googleAdminCookie } from '../auth/google-admin-config'

const origin = 'http://127.0.0.1:8011'
const blocked = `${googleAdminCookie}=owner-fixture; ${googleAdminAttemptCookie}=attempt-fixture`
const learnerCookie = '__Host-tds-google-session=learner-fixture'
const scoped = `${learnerCookie}; ${blocked}; payload-token=native-fixture`
const url = origin + '/api/media?depth=1'

test('a Next OAuth-free learner request is passed through unchanged', async () => {
  const native = new NextRequest(origin + '/api/users/login', {
    method: 'POST', headers: {'Content-Type': 'application/json', cookie: learnerCookie},
    body: JSON.stringify({email: 'fixture@example.invalid'}),
  })
  assert.equal(learnerPayloadRequest(native), native)
  assert.equal((await native.json()).email, 'fixture@example.invalid')
})

test('scoped Next GET preserves URL/query, method, headers and other cookies', () => {
  const native = new NextRequest(url, {headers: {cookie: scoped, 'X-Fixture-Transport': 'retained'}})
  const remapped = learnerPayloadRequest(native)
  assert.notEqual(remapped, native)
  assert.equal(remapped.method, 'GET')
  assert.equal(remapped.url, native.url)
  assert.equal(remapped.headers.get('X-Fixture-Transport'), 'retained')
  assert.equal(remapped.headers.get('cookie'), learnerCookie + '; payload-token=native-fixture')
  assert.equal(native.headers.get('cookie'), scoped)
  assert.equal(remapped.body, null)
})

test('scoped Next multipart PATCH preserves boundary, file bytes, fields, headers and abort', async () => {
  const data = new FormData()
  const bytes = Uint8Array.from([37, 80, 68, 70, 10, 0, 255, 42])
  data.set('_payload', JSON.stringify({course: 99}))
  data.set('file', new Blob([bytes], {type: 'application/pdf'}), 'transport-fixture.pdf')
  const abort = new AbortController()
  const native = new NextRequest(url, {method: 'PATCH', headers: {cookie: scoped, 'X-Fixture-Transport': 'retained'},
    body: data, signal: abort.signal})
  const remapped = learnerPayloadRequest(native)
  assert.equal(remapped.method, 'PATCH')
  assert.equal(remapped.url, native.url)
  assert.equal(remapped.headers.get('content-type'), native.headers.get('content-type'))
  assert.equal(remapped.headers.get('cookie'), learnerCookie + '; payload-token=native-fixture')
  assert.equal(remapped.headers.get('X-Fixture-Transport'), 'retained')
  const copy = await remapped.formData()
  assert.deepEqual(JSON.parse(String(copy.get('_payload'))), {course: 99})
  const file = copy.get('file')
  assert.ok(file instanceof File)
  assert.equal(file.name, 'transport-fixture.pdf')
  assert.equal(file.type, 'application/pdf')
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes)
  abort.abort()
  assert.equal(remapped.signal.aborted, true)
})

test('scoped Next JSON POST still supplies the original learner login body', async () => {
  const credentials = {email: 'fixture@example.invalid', password: 'not-a-real-password'}
  const native = new NextRequest(origin + '/api/users/login', {method: 'POST',
    headers: {cookie: scoped, 'Content-Type': 'application/json'}, body: JSON.stringify(credentials)})
  const remapped = learnerPayloadRequest(native)
  assert.equal(remapped.url, native.url)
  assert.equal(remapped.method, 'POST')
  assert.equal(remapped.headers.get('content-type'), 'application/json')
  assert.equal(remapped.headers.get('cookie'), learnerCookie + '; payload-token=native-fixture')
  assert.deepEqual(await remapped.json(), credentials)
})
