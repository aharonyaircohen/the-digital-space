import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {seedSite} from '../site/seed.ts'

function staging(t) {
  const previous = process.env.APP_ENV
  process.env.APP_ENV = 'staging'
  t.after(() => previous === undefined ? delete process.env.APP_ENV : process.env.APP_ENV = previous)
}

function database(initial = []) {
  const rows = structuredClone(initial)
  const writes = []
  const payload = {
    async find({collection, where}) {
      const [key, {equals}] = Object.entries(where)[0]
      const docs = rows.filter(row => row.collection === collection && row.data[key] === equals).map(row => row.data)
      return {docs: structuredClone(docs), totalDocs: docs.length}
    },
    async findByID({collection, id}) {
      return structuredClone(rows.find(row => row.collection === collection && row.data.id === id).data)
    },
    async create({collection, data}) {
      writes.push({collection, data: structuredClone(data)})
      const doc = {...structuredClone(data), id: rows.length + 1, ...(collection === 'site-article-media' ? {url: '/admin/api/site-article-media/file/fixture.png'} : {})}
      rows.push({collection, data: doc})
      return doc
    },
    async update() { assert.fail('Seed must never update existing content') },
    async delete() { assert.fail('Seed must never delete content') },
  }
  return {payload, rows, writes}
}

test('seed creates every missing CMS object once; second run writes nothing', async t => {
  staging(t)
  const db = database()
  await seedSite(db.payload)
  assert.equal(db.writes.length, 83)
  assert.deepEqual(db.rows.filter(r => r.collection === 'site-pages').map(r => r.data.path), ['/', '/water', '/courses', '/home', '/courses/masa-banishima/overview', '/systems'])
  assert.deepEqual(db.rows.filter(r => r.collection === 'courses').map(r => r.data.slug), ['site-catalog-masa', 'site-catalog-water'])
  const before = structuredClone(db.rows)
  await seedSite(db.payload)
  assert.deepEqual(db.rows, before)
  assert.equal(db.writes.length, 83)
})

for (const status of ['published', 'draft', 'archived']) {
  test(`existing ${status} content is never overwritten, including missing legacy fields`, async t => {
    staging(t)
    const db = database()
    await seedSite(db.payload)
    for (const {collection, data} of db.rows) {
      data._status = status === 'archived' ? 'published' : status
      if (status === 'archived') {
        data.archivedAt = '2026-12-18T12:00:00.000Z'
        data.archivedBy = 42
        data.archiveReason = 'Retained editor fixture'
      }
      data.title = 'Editor-owned fixture'
      // Each of these deliberately triggers an old seed backfill branch.
      if (collection === 'site-pages' && data.path === '/') {
        data.sections = [{id: 'editor-section', anchor: 'explore', title: 'Edited section'}]
      }
      if (collection === 'site-systems') data.article = ''
      if (collection === 'site-menus') data.links = [{href: '/editor', label: 'Editor link'}]
      if (collection === 'site-journeys') data.copy = {title: 'Editor journey'}
      if (collection === 'courses') data.catalog = {display: 'hidden', title: 'Editor catalog'}
    }
    const before = structuredClone(db.rows)
    const writes = db.writes.length
    await seedSite(db.payload)
    await seedSite(db.payload)
    assert.deepEqual(db.rows, before)
    assert.equal(db.writes.length, writes)
  })
}

test('partial seed preserves existing content and fills only absent keys', async t => {
  staging(t)
  const initial = [{collection: 'site-pages', data: {id: 42, path: '/', _status: 'draft', title: 'Pending editor draft'}}]
  const db = database(initial)
  await seedSite(db.payload)
  assert.deepEqual(db.rows[0], initial[0])
  assert.equal(db.writes.length, 82)
  assert.equal(db.writes.some(row => row.data.path === '/'), false)
})

test('seed rejects production even with localProof enabled, before touching DB', async t => {
  staging(t)
  process.env.APP_ENV = 'production'
  await assert.rejects(seedSite({}, true), /staging-only/)
})

test('standalone CMS runner rejects non-staging before initializing Payload', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'staging/seed-site.ts'], {
    encoding: 'utf8', env: {...process.env, APP_ENV: 'production'}, timeout: 15000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /\[site-seed\] failed/)
  assert.doesNotMatch(result.stdout, /insert-if-missing complete/)
})

function deployEnvironment(t, mode) {
  for (const [key, value] of Object.entries({APP_ENV: mode, RENDER: 'true', NODE_ENV: 'production', PAYLOAD_DROP_DATABASE: 'false'})) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => previous === undefined ? delete process.env[key] : process.env[key] = previous)
  }
}

for (const mode of ['staging', 'production']) {
  test(`${mode} deploy seed creates missing rows once and preserves editor content on repeat`, async t => {
    deployEnvironment(t, mode)
    const db = database([{collection: 'site-pages', data: {id: 42, path: '/', _status: 'draft', title: 'Editor content'}}])
    const existing = structuredClone(db.rows[0])
    await seedSite(db.payload, 'deploy')
    assert.equal(db.writes.length, 82)
    assert.deepEqual(db.rows[0], existing)
    for (const {data} of db.rows) data.title = 'Edited after seed'
    const before = structuredClone(db.rows)
    await seedSite(db.payload, 'deploy')
    assert.deepEqual(db.rows, before)
    assert.equal(db.writes.length, 82)
  })
}

for (const invalid of [{APP_ENV: 'local'}, {RENDER: 'false'}, {NODE_ENV: 'development'}, {PAYLOAD_DROP_DATABASE: 'true'}]) {
  test(`deploy seed rejects invalid authorization ${Object.keys(invalid)[0]} before DB access`, async t => {
    deployEnvironment(t, 'production')
    Object.assign(process.env, invalid)
    await assert.rejects(seedSite({}, 'deploy'), /CMS deploy seed requires/)
  })
}

test('shared runner rejects local environment before Payload initialization', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'deployment/seed-site.ts'], {
    encoding: 'utf8', env: {...process.env, APP_ENV: 'local'}, timeout: 15000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /\[site-seed\] failed/)
  assert.doesNotMatch(result.stdout, /insert-if-missing complete/)
})

// The runtime URL is restricted; the owner URL differs only by role. Mocks
// verify staging processes see exactly their permitted credentials: the
// migration child gets the owner URL as DATABASE_URL with MIGRATION_DATABASE_URL
// removed, while seed/bootstrap/listener get only the restricted runtime URL.
// Production retains its existing single-owner migration/seed contract.
const runtimeUrl = 'postgresql://runtime:runtimesecret@127.0.0.1:5432/appdb'
const ownerUrl = 'postgresql://owner:ownersecret@127.0.0.1:5432/appdb'

const startupCases = [
  ...['', 'migration', 'seed', 'bootstrap'].map(failure => ({mode: 'staging', failure, migration: ownerUrl, runtime: runtimeUrl})),
  ...['', 'migration', 'seed'].map(failure => ({mode: 'production', failure, migration: '', runtime: ownerUrl})),
  ...[undefined, '', ' \t\n'].map(migration => ({mode: 'staging', failure: '', migration, runtime: runtimeUrl})),
  ...[undefined, '', ' \t\n'].map(blank => ({mode: 'staging', failure: 'validation', migration: blank, runtime: blank})),
]

for (const {mode, failure, migration, runtime} of startupCases) {
  test(`${mode} deployment preserves its credential contract and orders migrations/seed; failure=${failure || 'none'}; migration=${JSON.stringify(migration)}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-startup-'))
    mkdirSync(join(dir, 'node_modules/.bin'), {recursive: true})
    mkdirSync(join(dir, 'bin'))
    mkdirSync(join(dir, 'deployment'))
    mkdirSync(join(dir, 'staging'))
    writeFileSync(join(dir, 'staging/start-runtime.sh'), readFileSync(new URL('../staging/start-runtime.sh', import.meta.url)))
    writeFileSync(join(dir, 'deployment/migrate-deploy.sh'), readFileSync(new URL('../deployment/migrate-deploy.sh', import.meta.url)))
    writeFileSync(join(dir, 'deployment/migration-urls.mjs'), readFileSync(new URL('../deployment/migration-urls.mjs', import.meta.url)))
    writeFileSync(join(dir, 'start.sh'), readFileSync(new URL('../staging/start-render.sh', import.meta.url)))
    const trace = join(dir, 'trace')
    const check = (stage, expected) => `echo ${stage} >> "$TRACE"; [ "$DATABASE_URL" = "${expected}" ] && [ -z "\${MIGRATION_DATABASE_URL:-}" ] || echo BAD-${stage} >> "$TRACE";`
    writeFileSync(join(dir, 'bin/node'), `#!/bin/sh
case "$*" in
  deployment/with-staging-runtime.mjs*) shift; unset MIGRATION_DATABASE_URL; exec "$@";;
  *migration-urls.mjs*) echo validate >> "$TRACE"; exec "$REAL_NODE" "$@";;
  *staging/start-server.mjs*) ${check('listener', '$RUNTIME_URL')} exit 0;;
  *migrate-render.ts*) ${check('migration', '$MIGRATION_URL')} [ "$FAILURE" != migration ]; exit $?;;
  *deploySeedEnvironment*) echo "$APP_ENV";;
  *) exit 0;;
esac
`, {mode: 0o700})
    writeFileSync(join(dir, 'bin/npm'), `#!/bin/sh
case "$*" in
  'run migrate:deploy') exec bash deployment/migrate-deploy.sh;;
  'run migrate') ${check('migration', '$MIGRATION_URL')} [ "$FAILURE" != migration ]; exit $?;;
esac
exit 2
`, {mode: 0o700})
    writeFileSync(join(dir, 'node_modules/.bin/tsx'), `#!/bin/sh
case "$*" in
  *seed-site.ts*) ${check('seed', '$SEED_URL')} [ "$FAILURE" != seed ]; exit $?;;
  *bootstrap.ts*) ${check('bootstrap', '$RUNTIME_URL')} [ "$FAILURE" != bootstrap ]; exit $?;;
esac
exit 2
`, {mode: 0o700})
    writeFileSync(join(dir, 'node_modules/.bin/next'), `#!/bin/sh
echo listener >> "$TRACE"
[ "$DATABASE_URL" = "$RUNTIME_URL" ] && [ -z "\${MIGRATION_DATABASE_URL:-}" ] || echo BAD-listener >> "$TRACE"
`, {mode: 0o700})
    const env = {...process.env, APP_ENV: mode, PATH: join(dir, 'bin') + ':' + process.env.PATH, TRACE: trace, FAILURE: failure, PORT: '8999',
      REAL_NODE: process.execPath, DATABASE_URL: runtime, MIGRATION_DATABASE_URL: migration, RUNTIME_URL: runtime,
      MIGRATION_URL: migration?.trim() || runtime, SEED_URL: runtime}
    if (runtime === undefined) delete env.DATABASE_URL
    if (migration === undefined) delete env.MIGRATION_DATABASE_URL
    const result = spawnSync('bash', [mode === 'staging' ? 'start.sh' : 'deployment/migrate-deploy.sh'], {cwd: dir, encoding: 'utf8', timeout: 15000,
      env})
    assert.equal(result.status, failure ? 1 : 0, result.stderr)
    for (const credential of [runtimeUrl, ownerUrl]) {
      assert.equal((result.stdout + result.stderr).includes(credential), false, 'deployment output must not leak credentials')
    }
    const traceLines = readFileSync(trace, 'utf8').trim().split('\n')
    assert.equal(traceLines.some(line => line.startsWith('BAD-')), false, 'every process must receive only its permitted credential')
    if (failure === 'validation') {
      assert.match(result.stderr, /DATABASE_URL is required/)
      assert.deepEqual(traceLines, ['validate'])
      return
    }
    const validation = mode === 'staging' ? ['validate'] : []
    assert.deepEqual(traceLines, [...validation, ...(failure === 'migration' ? ['migration']
      : failure === 'seed' || mode === 'production' ? ['migration', 'seed']
        : failure === 'bootstrap' ? ['migration', 'seed', 'bootstrap']
          : ['migration', 'seed', 'bootstrap', 'listener'])])
  })
}

test('staging blueprints separate restricted runtime and managed owner credentials', () => {
  for (const file of ['staging/render.preview.yaml', 'staging/render.tdspace.yaml']) {
    const text = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    assert.match(text, /- key: DATABASE_URL\n\s+sync: false/)
    assert.match(text, /- key: MIGRATION_DATABASE_URL\n\s+fromDatabase:\n\s+name: course-hub-private-preview-db\n\s+property: connectionString/)
    assert.doesNotMatch(text, /- key: DATABASE_URL\n\s+fromDatabase/)
  }
})

test('production blueprint selects the shared deploy runner', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(pkg.scripts['migrate:deploy'], 'bash deployment/migrate-deploy.sh')
  assert.match(readFileSync(new URL('../render.production.yaml', import.meta.url), 'utf8'), /preDeployCommand: npm run migrate:deploy\n/)
})
