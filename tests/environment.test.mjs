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
} from '../staging/environment.ts'

const production = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://app:example@database.internal/course_hub',
  PAYLOAD_SECRET: 'x'.repeat(32),
  SERVER_URL: 'https://courses.example.com',
  PAYLOAD_MEDIA_DIR: '/var/data/media',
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

test('production fails before boot when database, secret, URL or media configuration is missing', () => {
  for (const [name, message] of [
    ['DATABASE_URL', /DATABASE_URL/],
    ['PAYLOAD_SECRET', /PAYLOAD_SECRET/],
    ['SERVER_URL', /SERVER_URL/],
    ['PAYLOAD_MEDIA_DIR', /PAYLOAD_MEDIA_DIR/],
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
