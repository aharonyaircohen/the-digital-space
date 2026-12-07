// The guard in next.config.mjs validates capture config at config load during Next startup. Each
// child here only imports the real config module -- no `next start`, no DB/network client, no
// listener. The child environment is built from scratch so real email/deployment values are never
// inherited.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('../', import.meta.url))
const secret = 'synthetic-payload-secret-0123456789abcdef'
const databaseURL = 'postgres://synthetic:synthetic@127.0.0.1:5432/synthetic'
const captureDir = '/tmp/synthetic-capture'
const productionRefusal = 'EMAIL_TRANSPORT=capture is not allowed in production'
const unknownRefusal = 'EMAIL_TRANSPORT must be capture when set'
const loadConfig = settings => spawnSync(process.execPath,
  ['--input-type=module', '--eval', 'await import("./next.config.mjs")'], {
    cwd: root,
    encoding: 'utf8',
    env: {PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: '/tmp', ...settings},
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
  })
const succeeds = (settings, label) => {
  const result = loadConfig(settings)
  assert.equal(result.error, undefined, `${label}: ${result.error?.message ?? ''}`)
  assert.equal(result.status, 0, `${label}: ${result.stderr.slice(0, 400)}`)
}
const refused = (settings, message, label) => {
  const result = loadConfig(settings)
  assert.equal(result.error, undefined, `${label}: ${result.error?.message ?? ''}`)
  assert.notEqual(result.status, 0, `${label}: unsafe capture config must fail at config load`)
  assert.ok(result.stderr.includes(`Error: ${message}`), `${label}: ${result.stderr.slice(0, 400)}`)
  assert.equal(result.stderr.includes(secret), false, `${label}: refusal must not echo inputs`)
  assert.equal(result.stderr.includes(databaseURL), false, `${label}: refusal must not echo inputs`)
}
// Everything below is synthetic and otherwise valid, so a failure can only come from the guard.
const productionConfig = {
  APP_ENV: 'production', NODE_ENV: 'production', DATABASE_URL: databaseURL, PAYLOAD_SECRET: secret,
  SERVER_URL: 'https://synthetic.example.invalid',
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef', R2_BUCKET: 'synthetic-bucket',
  R2_ACCESS_KEY_ID: 'synthetic-access-key-id', R2_SECRET_ACCESS_KEY: 'synthetic-secret-access-key',
}
const invalidOrdinaryEmail = {
  EMAIL_SENDING_ENABLED: 'not-a-boolean', EMAIL_PROVIDER: 'not-a-provider',
  EMAIL_ALLOWLIST: 'not-an-email', EMAIL_LINK_SECRET: 'short',
}

test('next.config.mjs refuses capture in an otherwise fully configured production', () => {
  succeeds(productionConfig, 'valid production config without capture')
  refused({...productionConfig, EMAIL_TRANSPORT: 'capture', EMAIL_CAPTURE_DIR: captureDir},
    productionRefusal, 'production capture')
})

test('next.config.mjs refuses a nonempty unknown EMAIL_TRANSPORT at load', () => {
  for (const transport of ['bogus', ' capture ']) {
    refused({APP_ENV: 'local', NODE_ENV: 'development', EMAIL_TRANSPORT: transport,
      EMAIL_CAPTURE_DIR: captureDir}, unknownRefusal, `transport ${JSON.stringify(transport)}`)
  }
})

test('unset or empty EMAIL_TRANSPORT imports cleanly and validates nothing new', () => {
  const local = {APP_ENV: 'local', NODE_ENV: 'development', ...invalidOrdinaryEmail}
  succeeds(local, 'unset transport')
  succeeds({...local, EMAIL_TRANSPORT: '', EMAIL_CAPTURE_DIR: 'relative'}, 'empty transport')
  succeeds({...productionConfig, EMAIL_TRANSPORT: '', EMAIL_CAPTURE_DIR: 'relative', ...invalidOrdinaryEmail},
    'empty transport with a production config')
})

test('explicit local benchmark production accepts capture with an HTTP URL and no R2 settings', () => {
  succeeds({APP_ENV: 'local', NODE_ENV: 'production', PAYLOAD_LOCAL_BENCHMARK: '1',
    DATABASE_URL: databaseURL, PAYLOAD_SECRET: secret, SERVER_URL: 'http://127.0.0.1:8866',
    EMAIL_TRANSPORT: 'capture', EMAIL_CAPTURE_DIR: captureDir}, 'local benchmark capture')
})
