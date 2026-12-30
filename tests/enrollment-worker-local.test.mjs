import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import test from 'node:test'

const baseline = {PATH: process.env.PATH, APP_ENV: 'local', NODE_ENV: 'production',
  DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/t101_worker_restored',
  EMAIL_TRANSPORT: 'capture', EMAIL_PROVIDER: 'log', EMAIL_SENDING_ENABLED: 'true',
  EMAIL_ALLOWED_TYPES: 'enrollment-confirmation', EMAIL_ENROLLMENT_CUTOFF: '2026-12-30T00:00:00Z',
  EMAIL_LINK_SECRET: 'synthetic-only-local-secret-at-least-32-characters',
  EMAIL_CAPTURE_DIR: '/must-not-be-created-t101/captures',
  SERVER_URL: 'https://course-hub-private-preview.onrender.com'}

// Each invalid configuration must fail before network probing, DB access or writes.
for (const [label, patch, message] of [
  ['inherited provider credentials', {BREVO_API_KEY: 'synthetic-invalid'}, 'Use the documented env -i invocation'],
  ['recipient allowlist concealing old enrollments', {EMAIL_ALLOWLIST: 'test@example.invalid'}, 'Use the documented env -i invocation'],
  ['inherited runtime injection', {NODE_OPTIONS: '--no-warnings'}, 'Use the documented env -i invocation'],
  ['production mode', {APP_ENV: 'production'}, 'local'],
  ['remote database', {DATABASE_URL: 'postgres://postgres@remote.example.invalid:5432/db'}, '127.0.0.1'],
  ['real provider selection', {EMAIL_PROVIDER: 'brevo'}, 'log'],
  ['noncapture transport', {EMAIL_TRANSPORT: ''}, 'capture'],
]) {
  test(`local worker check rejects ${label}`, () => {
    const result = spawnSync(process.execPath, ['ops/qa/enrollment-worker-local.mjs'], {
      env: {...baseline, ...patch}, encoding: 'utf8', timeout: 5000,
    })
    assert.equal(result.error, undefined)
    assert.equal(result.status, 1)
    assert(result.stderr.includes(message))
    assert(!result.stderr.includes('ENOTFOUND'))
    assert(!result.stderr.includes('ECONNREFUSED'))
  })
}
