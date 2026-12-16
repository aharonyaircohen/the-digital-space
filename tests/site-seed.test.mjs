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
      const doc = {...structuredClone(data), id: rows.length + 1}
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
  assert.equal(db.writes.length, 9)
  assert.deepEqual(db.rows.filter(r => r.collection === 'site-pages').map(r => r.data.path), ['/', '/water', '/courses'])
  assert.deepEqual(db.rows.filter(r => r.collection === 'courses').map(r => r.data.slug), ['site-catalog-masa', 'site-catalog-water'])
  const before = structuredClone(db.rows)
  await seedSite(db.payload)
  assert.deepEqual(db.rows, before)
  assert.equal(db.writes.length, 9)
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
  assert.equal(db.writes.length, 8)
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

for (const failure of ['', 'migration', 'seed']) {
  test(`staging startup orders migrations, CMS seed, bootstrap, listener; failure=${failure || 'none'}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-startup-'))
    mkdirSync(join(dir, 'node_modules/.bin'), {recursive: true})
    mkdirSync(join(dir, 'bin'))
    writeFileSync(join(dir, 'start.sh'), readFileSync(new URL('../staging/start-render.sh', import.meta.url)))
    const trace = join(dir, 'trace')
    writeFileSync(join(dir, 'bin/node'), `#!/bin/sh
case "$*" in
  *migrate-render.ts*) echo migration >> "$TRACE"; [ "$FAILURE" != migration ]; exit $?;;
  *) exit 0;;
esac
`, {mode: 0o700})
    writeFileSync(join(dir, 'node_modules/.bin/tsx'), `#!/bin/sh
case "$*" in
  *seed-site.ts*) echo seed >> "$TRACE"; [ "$FAILURE" != seed ]; exit $?;;
  *bootstrap.ts*) echo bootstrap >> "$TRACE"; exit 0;;
esac
exit 2
`, {mode: 0o700})
    writeFileSync(join(dir, 'node_modules/.bin/next'), '#!/bin/sh\necho listener >> "$TRACE"\n', {mode: 0o700})
    const result = spawnSync('bash', ['start.sh'], {cwd: dir, encoding: 'utf8', timeout: 15000,
      env: {...process.env, PATH: join(dir, 'bin') + ':' + process.env.PATH, TRACE: trace, FAILURE: failure, PORT: '8999'}})
    assert.equal(result.status, failure ? 1 : 0)
    assert.deepEqual(readFileSync(trace, 'utf8').trim().split('\n'), failure === 'migration' ? ['migration']
      : failure === 'seed' ? ['migration', 'seed'] : ['migration', 'seed', 'bootstrap', 'listener'])
  })
}
