import assert from 'node:assert/strict'
import test from 'node:test'
import {
  appEnvironment,
  isRenderStaging,
  isTdspaceStaging,
  localBenchmarkEnabled,
  localPreviewEnabled,
  proofDistDir,
  publicBootstrapAllowed,
  readAppConfig,
  readMediaStorage,
} from '../staging/environment.ts'

const production = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://app:example@database.internal/course_hub',
  PAYLOAD_SECRET: 'x'.repeat(32),
  SERVER_URL: 'https://courses.example.com',
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_BUCKET: 'private-media',
  R2_ACCESS_KEY_ID: 'fixture-key',
  R2_SECRET_ACCESS_KEY: 'fixture-secret',
}

test('production ignores demo and benchmark flags even on the former demo host', () => {
  const env = {
    ...production,
    NODE_ENV: 'development',
    PAYLOAD_RENDER_STAGING: '1',
    RENDER: 'true',
    RENDER_EXTERNAL_HOSTNAME: 'tdspace.onrender.com',
    RENDER_SERVICE_ID: 'srv-dc3itaq9lscs73b26tl0',
    TDSPACE_LOCAL_PUBLIC_PREVIEW: '1',
    PAYLOAD_LOCAL_BENCHMARK: '1',
    PAYLOAD_PROOF_DIST: '.next-proof/preview',
  }
  assert.equal(readAppConfig(env).serverURL, production.SERVER_URL)
  assert.equal(isRenderStaging(env), false)
  assert.equal(isTdspaceStaging(env), false)
  assert.equal(localPreviewEnabled(env), false)
  assert.equal(localBenchmarkEnabled(env), false)
  assert.equal(proofDistDir(env), '.next')
  assert.equal(publicBootstrapAllowed(['users', 'first-register'], env), false)
  assert.equal(publicBootstrapAllowed(['create-first-user'], env), false)
  assert.equal(publicBootstrapAllowed(['users', 'reset-password'], env), true)
})

test('production fails before boot when database, secret, URL or R2 configuration is missing', () => {
  for (const [name, message] of [
    ['DATABASE_URL', /DATABASE_URL/],
    ['PAYLOAD_SECRET', /PAYLOAD_SECRET/],
    ['SERVER_URL', /SERVER_URL/],
    ...['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].map(name => [name, new RegExp(name)]),
  ]) {
    assert.throws(() => readAppConfig({ ...production, [name]: undefined }), message)
  }
  const env = { ...production, SERVER_URL: undefined, NEXT_PUBLIC_SERVER_URL: 'https://courses.example.com/' }
  assert.equal(readAppConfig(env).serverURL, production.SERVER_URL)
})

test('production rejects malformed settings and destructive database mode', () => {
  assert.throws(() => appEnvironment({ APP_ENV: 'demo' }), /APP_ENV/)
  assert.throws(() => readAppConfig({ ...production, SERVER_URL: 'http://example.com' }), /HTTPS origin/)
  assert.throws(() => readAppConfig({ ...production, SERVER_URL: 'https://example.com/path' }), /HTTPS origin/)
  assert.throws(() => readAppConfig({ ...production, DATABASE_URL: 'https://example.com' }), /PostgreSQL/)
  assert.throws(() => readAppConfig({ ...production, PAYLOAD_DROP_DATABASE: 'true' }), /disabled in production/)
})

test('local and legacy Render staging keep their separate behavior', () => {
  assert.equal(appEnvironment({}), 'local')
  assert.equal(publicBootstrapAllowed(['users', 'first-register'], {}), true)
  assert.equal(localPreviewEnabled({ TDSPACE_LOCAL_PUBLIC_PREVIEW: '1', NODE_ENV: 'development' }), true)
  const staging = {
    ...production,
    APP_ENV: undefined,
    SERVER_URL: undefined,
    DATABASE_URL: 'postgresql://app:example@dpg-abc-a/course_hub',
    PAYLOAD_RENDER_STAGING: '1',
    PAYLOAD_MEDIA_DIR: '/tmp/staging-media',
    RENDER: 'true',
    RENDER_EXTERNAL_HOSTNAME: 'tdspace.onrender.com',
    RENDER_SERVICE_ID: 'srv-dc3itaq9lscs73b26tl0',
  }
  assert.equal(readAppConfig(staging).serverURL, 'https://tdspace.onrender.com')
  assert.equal(isTdspaceStaging(staging), true)
  assert.equal(publicBootstrapAllowed(['users', 'reset-password'], staging), false)
})

test('R2 is opt-in outside production and uses the private Cloudflare endpoint', () => {
  assert.deepEqual(readMediaStorage({ APP_ENV: 'local' }), { kind: 'disk', directory: 'media' })
  assert.deepEqual(readMediaStorage({
    APP_ENV: 'staging', PAYLOAD_MEDIA_DIR: '/tmp/demo-media',
  }), { kind: 'disk', directory: '/tmp/demo-media' })
  assert.throws(() => readMediaStorage({ R2_BUCKET: 'private-media' }), /R2_ACCOUNT_ID/)
  const env = { ...production, R2_PUBLIC_URL: 'https://public.example.com' }
  for (const APP_ENV of ['local', 'staging', 'production']) {
    const config = readMediaStorage({ ...env, APP_ENV })
    assert.deepEqual(config, {
      kind: 'r2',
      endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
      bucket: 'private-media',
      accessKeyId: 'fixture-key',
      secretAccessKey: 'fixture-secret',
    })
  }
})

test('S3 fixture endpoints are restricted to local development loopback', () => {
  const env = { ...production, APP_ENV: 'local', R2_LOCAL_ENDPOINT: 'http://127.0.0.1:9581' }
  assert.equal(readMediaStorage(env).endpoint, env.R2_LOCAL_ENDPOINT)
  assert.throws(() => readMediaStorage({ ...env, R2_LOCAL_ENDPOINT: 'http://outside.example:9581' }), /loopback/)
  assert.match(readMediaStorage({ ...env, NODE_ENV: 'production' }).endpoint, /cloudflarestorage\.com$/)
  assert.match(readMediaStorage({ ...env, APP_ENV: 'production' }).endpoint, /cloudflarestorage\.com$/)
})
