import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import test from 'node:test'
import {
  screeningCookieMaxAge,
  screeningCookieOptions,
  screeningCookiePath,
  screeningTokenKeyDomain,
  screeningTokenTtlSeconds,
  signScreeningToken,
  verifyScreeningToken,
} from '../landing/screening-token.ts'

// Synthetic secret, record id and version only. Nothing here is real data.
const env = {PAYLOAD_SECRET: 'synthetic-payload-secret-for-tests-only'}
const version = 'synthetic-v1'
const NOW = 1800000000

const goodPayload = () => ({recordId: 42, version, issuedAt: NOW})

function signPayload(payload, secret = env.PAYLOAD_SECRET) {
  const key = createHmac('sha256', secret).update(screeningTokenKeyDomain).digest()
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  const part = Buffer.from(text).toString('base64url')
  const signature = createHmac('sha256', key).update(part).digest('base64url')
  return `${part}.${signature}`
}

const decodePayload = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'))
const flipFirst = (value) => (value[0] === 'A' ? 'B' : 'A') + value.slice(1)

test('screening cookie options are hardened with a two-hour lifetime', () => {
  assert.equal(screeningTokenTtlSeconds, 7200)
  assert.equal(screeningCookieMaxAge, 7200)
  assert.equal(screeningCookiePath, '/courses/masa-banishima')
  assert.deepEqual(screeningCookieOptions({NODE_ENV: 'production'}), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/courses/masa-banishima',
    secure: true,
    maxAge: 7200,
  })
  for (const injected of [{}, {NODE_ENV: 'development'}, {NODE_ENV: 'test'}, {NODE_ENV: 'Production'}]) {
    const options = screeningCookieOptions(injected)
    assert.equal(options.secure, false)
    assert.equal(options.httpOnly, true)
    assert.equal(options.sameSite, 'lax')
    assert.equal(options.path, '/courses/masa-banishima')
    assert.equal(options.maxAge, 7200)
  }
})

test('signed tokens round-trip and carry only record id, version and issuedAt', () => {
  const token = signScreeningToken({recordId: 42, version}, {env, now: NOW})
  assert.equal(typeof token, 'string')
  assert.deepEqual(decodePayload(token), goodPayload())
  assert.deepEqual(Object.keys(decodePayload(token)).sort(), ['issuedAt', 'recordId', 'version'])
  assert.equal('answers' in decodePayload(token), false)

  assert.deepEqual(verifyScreeningToken(token, version, {env, now: NOW}), goodPayload())
  assert.deepEqual(verifyScreeningToken(token, version, {env, now: NOW + 7199}), goodPayload())
  assert.equal(verifyScreeningToken(token, version, {env, now: NOW + 7200}), null)
  assert.equal(verifyScreeningToken(token, version, {env, now: NOW - 1}), null)
  assert.equal(verifyScreeningToken(token, 'other-version', {env, now: NOW}), null)
})

test('signing rejects invalid record ids, versions, clocks and missing secrets', () => {
  for (const recordId of [0, -1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null, undefined]) {
    assert.equal(signScreeningToken({recordId, version}, {env, now: NOW}), null)
  }
  for (const badVersion of ['', '   ', 'v'.repeat(129), 1, null, undefined]) {
    assert.equal(signScreeningToken({recordId: 1, version: badVersion}, {env, now: NOW}), null)
  }
  assert.notEqual(signScreeningToken({recordId: 1, version: 'v'.repeat(128)}, {env, now: NOW}), null)
  for (const now of [-1, 1.5, NaN, Infinity, '1']) {
    assert.equal(signScreeningToken({recordId: 1, version}, {env, now}), null)
  }
  for (const missing of [{}, {PAYLOAD_SECRET: undefined}, {PAYLOAD_SECRET: ''}, {PAYLOAD_SECRET: 123}]) {
    assert.equal(signScreeningToken({recordId: 1, version}, {env: missing, now: NOW}), null)
  }
})

test('verification fails closed without a payload secret', () => {
  const token = signScreeningToken({recordId: 1, version}, {env, now: NOW})
  for (const missing of [{}, {PAYLOAD_SECRET: undefined}, {PAYLOAD_SECRET: ''}, {PAYLOAD_SECRET: 123}]) {
    assert.equal(verifyScreeningToken(token, version, {env: missing, now: NOW}), null)
  }
})

test('verification rejects malformed tokens', () => {
  const token = signScreeningToken({recordId: 1, version}, {env, now: NOW})
  const [payload, signature] = token.split('.')
  const cases = [
    undefined,
    null,
    123,
    {},
    '',
    'abc',
    'abc.def',
    `${payload}.`,
    `.${signature}`,
    `${payload}.${signature}.extra`,
    '!!!.???',
    `${payload}.${'A'.repeat(42)}`,
    `${payload}.${'A'.repeat(44)}`,
    `${payload}x.${signature}`,
    `${payload}.${flipFirst(signature)}`,
    `${flipFirst(payload)}.${signature}`,
    `${'a'.repeat(5000)}.${signature}`,
  ]
  for (const bad of cases) {
    assert.equal(verifyScreeningToken(bad, version, {env, now: NOW}), null)
  }
})

test('verification rejects tampering, another secret and a non-domain-separated key', () => {
  const token = signScreeningToken({recordId: 1, version}, {env, now: NOW})
  const other = signScreeningToken({recordId: 1, version}, {env: {PAYLOAD_SECRET: 'another-synthetic-secret'}, now: NOW})
  assert.notEqual(token, other)
  assert.equal(verifyScreeningToken(other, version, {env, now: NOW}), null)

  const part = Buffer.from(JSON.stringify(goodPayload())).toString('base64url')
  const rawSignature = createHmac('sha256', env.PAYLOAD_SECRET).update(part).digest('base64url')
  assert.equal(verifyScreeningToken(`${part}.${rawSignature}`, version, {env, now: NOW}), null)
})

test('verification rejects extra, missing and invalid payload fields even when signed', () => {
  assert.deepEqual(verifyScreeningToken(signPayload(goodPayload()), version, {env, now: NOW}), goodPayload())

  const invalid = [
    {...goodPayload(), extra: 'not allowed'},
    {...goodPayload(), answers: ['synthetic answer']},
    {recordId: 42, version},
    {recordId: 42, issuedAt: NOW},
    {version, issuedAt: NOW},
    {recordId: 0, version, issuedAt: NOW},
    {recordId: -1, version, issuedAt: NOW},
    {recordId: 1.5, version, issuedAt: NOW},
    {recordId: '42', version, issuedAt: NOW},
    {recordId: Number.MAX_SAFE_INTEGER + 1, version, issuedAt: NOW},
    {recordId: 42, version: '', issuedAt: NOW},
    {recordId: 42, version: 'v'.repeat(129), issuedAt: NOW},
    {recordId: 42, version: 1, issuedAt: NOW},
    {recordId: 42, version, issuedAt: -1},
    {recordId: 42, version, issuedAt: 1.5},
    {recordId: 42, version, issuedAt: '1'},
    {recordId: 42, version, issuedAt: NOW + 1},
    {recordId: 42, version, issuedAt: NOW - 7200},
    {recordId: 42, version: 'other-version', issuedAt: NOW},
  ]
  for (const payload of invalid) {
    assert.equal(verifyScreeningToken(signPayload(payload), version, {env, now: NOW}), null)
  }

  const stillFresh = {...goodPayload(), issuedAt: NOW - 7199}
  assert.deepEqual(verifyScreeningToken(signPayload(stillFresh), version, {env, now: NOW}), stillFresh)
})

test('verification rejects duplicate keys and non-canonical JSON', () => {
  const duplicate = `{"recordId":42,"version":"${version}","issuedAt":${NOW},"recordId":43}`
  assert.equal(verifyScreeningToken(signPayload(duplicate), version, {env, now: NOW}), null)

  const spaced = `{ "recordId": 42, "version": "${version}", "issuedAt": ${NOW} }`
  assert.equal(verifyScreeningToken(signPayload(spaced), version, {env, now: NOW}), null)
})
