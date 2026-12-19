import test from 'node:test'
import assert from 'node:assert/strict'
import {assertMigrationUrls, parsePostgresUrl} from '../deployment/migration-urls.mjs'

const runtime = 'postgresql://runtime:runtimesecret@127.0.0.1:5432/appdb'
const owner = 'postgresql://owner:ownersecret@127.0.0.1:5432/appdb'

test('accepts matching host/port/database with distinct roles', () => {
  assert.doesNotThrow(() => assertMigrationUrls({DATABASE_URL: runtime, MIGRATION_DATABASE_URL: owner}))
  // Default port and scheme aliases normalize to the same connection target.
  assert.doesNotThrow(() => assertMigrationUrls({
    DATABASE_URL: 'postgres://runtime:runtimesecret@127.0.0.1/appdb',
    MIGRATION_DATABASE_URL: 'postgresql://owner:ownersecret@127.0.0.1:5432/appdb',
  }))
})

test('rejects missing credentials before any mutation', () => {
  assert.throws(() => assertMigrationUrls({MIGRATION_DATABASE_URL: owner}), /DATABASE_URL is required/)
  assert.throws(() => assertMigrationUrls({DATABASE_URL: '   ', MIGRATION_DATABASE_URL: owner}), /DATABASE_URL is required/)
})

test('explicit migration URL takes precedence and trims surrounding whitespace', () => {
  assert.equal(assertMigrationUrls({DATABASE_URL: runtime, MIGRATION_DATABASE_URL: ` \t${owner}\n`}), owner)
})

for (const migration of [undefined, '', ' \t\n']) {
  test(`migration override ${JSON.stringify(migration)} falls back to the validated runtime URL`, () => {
    assert.equal(assertMigrationUrls({DATABASE_URL: ` ${runtime} `, MIGRATION_DATABASE_URL: migration}), runtime)
    for (const invalid of ['not a url', runtime + '?options=private-sentinel']) {
      assert.throws(() => assertMigrationUrls({DATABASE_URL: invalid, MIGRATION_DATABASE_URL: migration}),
        /DATABASE_URL must/)
    }
  })
}

for (const blank of [undefined, '', ' \t\n']) {
  test(`both credentials ${JSON.stringify(blank)} fail cleanly`, () => {
    assert.throws(() => assertMigrationUrls({DATABASE_URL: blank, MIGRATION_DATABASE_URL: blank}),
      {message: 'DATABASE_URL is required'})
  })
}

test('rejects the same role on both connections', () => {
  assert.throws(() => assertMigrationUrls({DATABASE_URL: runtime, MIGRATION_DATABASE_URL: runtime}), /different roles/)
})

test('rejects cross-database, cross-host and cross-port connections', () => {
  for (const migration of [
    'postgresql://owner:ownersecret@127.0.0.1:5432/otherdb',
    'postgresql://owner:ownersecret@10.0.0.9:5432/appdb',
    'postgresql://owner:ownersecret@127.0.0.1:5433/appdb',
  ]) {
    assert.throws(() => assertMigrationUrls({DATABASE_URL: runtime, MIGRATION_DATABASE_URL: migration}),
      /same database, host and port/)
  }
})

test('rejects malformed and non-postgres URLs with sanitized errors', () => {
  assert.throws(() => assertMigrationUrls({DATABASE_URL: 'not a url', MIGRATION_DATABASE_URL: owner}),
    /DATABASE_URL must be a valid PostgreSQL URL/)
  assert.throws(() => assertMigrationUrls({DATABASE_URL: 'https://x/y', MIGRATION_DATABASE_URL: owner}),
    /DATABASE_URL must be a valid PostgreSQL URL/)
  assert.throws(() => assertMigrationUrls({DATABASE_URL: runtime, MIGRATION_DATABASE_URL: 'postgresql://127.0.0.1/appdb'}),
    /MIGRATION_DATABASE_URL must include a username/)
  assert.throws(() => assertMigrationUrls({DATABASE_URL: runtime, MIGRATION_DATABASE_URL: 'postgresql:///appdb'}),
    /MIGRATION_DATABASE_URL must be a valid PostgreSQL URL/)
})

test('error messages never carry URLs, hosts, usernames or passwords', () => {
  const secrets = ['rtpass_zz11', 'owpass_qq22', '10.9.8.7', 'rt_user_9f3', 'ow_user_7c1', 'leakeddb']
  const sentinelRuntime = 'postgresql://rt_user_9f3:rtpass_zz11@10.9.8.7:5432/leakeddb'
  const sentinelOwner = 'postgresql://ow_user_7c1:owpass_qq22@127.0.0.1:5432/appdb'
  const cases = [
    {DATABASE_URL: sentinelRuntime, MIGRATION_DATABASE_URL: sentinelOwner},
    {DATABASE_URL: sentinelRuntime, MIGRATION_DATABASE_URL: sentinelRuntime},
  ]
  for (const env of cases) {
    assert.throws(() => assertMigrationUrls(env), error => {
      for (const secret of secrets) assert.doesNotMatch(error.message, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      return true
    })
  }
})

test('parsePostgresUrl decodes credentials without emitting them', () => {
  const parsed = parsePostgresUrl('postgresql://owner%40x:p%3Fss@host:5432/db%2Fname', 'MIGRATION_DATABASE_URL')
  assert.equal(parsed.username, 'owner@x')
  assert.equal(parsed.database, 'db%2Fname')
  assert.equal(parsed.port, '5432')
  assert.throws(() => parsePostgresUrl('postgresql://%ZZ:p@host/db', 'MIGRATION_DATABASE_URL'), /invalid username/)
})


test('rejects query parameters that override the effective role, target or startup role', () => {
  for (const key of ['user', 'password', 'host', 'port', 'database', 'dbname', 'options']) {
    for (const field of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
      const env = {DATABASE_URL: runtime, MIGRATION_DATABASE_URL: owner}
      env[field] += '?' + new URLSearchParams({[key]: 'sentinel-private-value'})
      assert.throws(() => assertMigrationUrls(env), error => {
        assert.match(error.message, /must not override its connection identity/)
        assert.doesNotMatch(error.message, /sentinel-private-value/)
        return true
      })
    }
  }
  assert.doesNotThrow(() => assertMigrationUrls({
    DATABASE_URL: runtime + '?sslmode=require', MIGRATION_DATABASE_URL: owner + '?sslmode=require',
  }))
})

test('uses node-postgres database path decoding when comparing targets', () => {
  assert.throws(() => assertMigrationUrls({
    DATABASE_URL: runtime.replace('appdb', 'db%2Fname'),
    MIGRATION_DATABASE_URL: owner.replace('appdb', 'db/name'),
  }), /same database, host and port/)
})
