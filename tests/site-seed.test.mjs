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

for (const status of ['published', 'draft']) {
  test(`existing ${status} content is never overwritten, including missing legacy fields`, async t => {
    staging(t)
    const db = database()
    await seedSite(db.payload)
    for (const {collection, data} of db.rows) {
      data._status = status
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

for (const mode of ['staging', 'production']) for (const failure of ['', 'migration', 'seed']) {
  test(`${mode} deployment orders migrations and seed; failure=${failure || 'none'}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-startup-'))
    mkdirSync(join(dir, 'node_modules/.bin'), {recursive: true})
    mkdirSync(join(dir, 'bin'))
    mkdirSync(join(dir, 'deployment'))
    writeFileSync(join(dir, 'deployment/migrate-deploy.sh'), readFileSync(new URL('../deployment/migrate-deploy.sh', import.meta.url)))
    writeFileSync(join(dir, 'start.sh'), readFileSync(new URL('../staging/start-render.sh', import.meta.url)))
    const trace = join(dir, 'trace')
    writeFileSync(join(dir, 'bin/node'), `#!/bin/sh
case "$*" in
  *migrate-render.ts*) echo migration >> "$TRACE"; [ "$FAILURE" != migration ]; exit $?;;
  *deploySeedEnvironment*) echo "$APP_ENV";;
  *) exit 0;;
esac
`, {mode: 0o700})
    writeFileSync(join(dir, 'bin/npm'), `#!/bin/sh
case "$*" in
  'run migrate:deploy') exec bash deployment/migrate-deploy.sh;;
  'run migrate') echo migration >> "$TRACE"; [ "$FAILURE" != migration ]; exit $?;;
esac
exit 2
`, {mode: 0o700})
    writeFileSync(join(dir, 'node_modules/.bin/tsx'), `#!/bin/sh
case "$*" in
  *seed-site.ts*) echo seed >> "$TRACE"; [ "$FAILURE" != seed ]; exit $?;;
  *bootstrap.ts*) echo bootstrap >> "$TRACE"; exit 0;;
esac
exit 2
`, {mode: 0o700})
    writeFileSync(join(dir, 'node_modules/.bin/next'), '#!/bin/sh\necho listener >> "$TRACE"\n', {mode: 0o700})
    const result = spawnSync('bash', [mode === 'staging' ? 'start.sh' : 'deployment/migrate-deploy.sh'], {cwd: dir, encoding: 'utf8', timeout: 15000,
      env: {...process.env, APP_ENV: mode, PATH: join(dir, 'bin') + ':' + process.env.PATH, TRACE: trace, FAILURE: failure, PORT: '8999'}})
    assert.equal(result.status, failure ? 1 : 0)
    assert.deepEqual(readFileSync(trace, 'utf8').trim().split('\n'), failure === 'migration' ? ['migration']
      : failure === 'seed' || mode === 'production' ? ['migration', 'seed'] : ['migration', 'seed', 'bootstrap', 'listener'])
  })
}

test('production blueprint selects the shared deploy runner', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  assert.equal(pkg.scripts['migrate:deploy'], 'bash deployment/migrate-deploy.sh')
  assert.match(readFileSync(new URL('../render.production.yaml', import.meta.url), 'utf8'), /preDeployCommand: npm run migrate:deploy\n/)
})
