import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import {stagingIdentity} from '../staging/survey-operations.mjs'

// Exercise the real report reader and transaction with a query-only fixture,
// without booting Payload or the unrelated learner visibility runtime.
const sourceUrl = new URL('../surveys/postgres.ts', import.meta.url)
const require = createRequire(sourceUrl)
const compiled = {exports: {}}
const js = ts.transpileModule(readFileSync(sourceUrl, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText
new Function('require', 'module', 'exports', js)(id => {
  if (['payload', '../content/visibility', './phase2.mjs'].includes(id)) return {}
  if (id.startsWith('.') && !/\.(ts|mjs)$/.test(id)) return require(id + '.ts')
  return require(id)
}, compiled, compiled.exports)
const {readSurveyReport} = compiled.exports
const a = {kind: 'scale', label: 'First', low: 'Low', high: 'High', key: 'a'}
const b = {...a, label: 'Second', key: 'b'}
const added = {...a, label: 'Inserted', key: 'new'}
const staging = {
  APP_ENV: 'staging', RENDER: 'true', RENDER_SERVICE_ID: stagingIdentity.service,
  RENDER_EXTERNAL_HOSTNAME: stagingIdentity.hostname, EMAIL_SENDING_ENABLED: 'false',
  DATABASE_URL: `postgres://fixture:fixture@${stagingIdentity.databaseHost}:${stagingIdentity.port}/${stagingIdentity.database}`,
}

async function report(t, overrides) {
  const env = {...process.env, ...staging, ...overrides}
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key]
  t.mock.property(process, 'env', env)
  const rows = [
    {name: 'Fixture', email: 'learner@example.invalid', before: [2, 5], after: [4, 1], before_snapshot: [a, b], after_snapshot: [b, a]},
    {name: 'No snapshot', email: 'missing@example.invalid', before: [3], after: null, before_snapshot: null, after_snapshot: null},
    {name: 'Unchanged', email: 'same@example.invalid', before: [1, null, 3], after: [2, 4], before_snapshot: [a, added, b], after_snapshot: [a, b]},
  ]
  const statements = []
  let released = false
  const db = {
    async query(sql) {
      statements.push(sql)
      if (sql.includes('SELECT legacy.*')) return {rows: [{before_questions: [a, added, b], after_questions: [a, b], locked: true}]}
      if (sql.includes('SELECT u.name')) return {rows}
      return {rows: []}
    },
    release() {released = true},
  }
  const result = await readSurveyReport({connect: async () => db}, 42)
  assert.equal(released, true)
  assert.equal(statements.at(-1), 'COMMIT')
  assert.deepEqual(result.beforeQuestions, [a, added, b])
  assert.deepEqual(result.afterQuestions, [a, b])
  assert.equal(result.locked, true)
  assert.deepEqual(Object.keys(result.rows[0]), ['name', 'email', 'before', 'after'])
  return {result, rows}
}

for (const [name, overrides] of Object.entries({
  production: {APP_ENV: 'production'},
  local: {APP_ENV: 'local'},
  'wrong service': {RENDER_SERVICE_ID: 'other'},
  'wrong hostname': {RENDER_EXTERNAL_HOSTNAME: 'other.invalid'},
  'wrong database': {DATABASE_URL: 'postgres://fixture:fixture@localhost/other'},
  'missing database': {DATABASE_URL: undefined},
  'email enabled': {EMAIL_SENDING_ENABLED: 'true'},
  'not Render': {RENDER: 'false'},
})) {
  test(`report preserves legacy answer arrays outside exact staging: ${name}`, async t => {
    const {result, rows} = await report(t, overrides)
    for (let i = 0; i < rows.length; i++) {
      assert.strictEqual(result.rows[i].before, rows[i].before)
      assert.strictEqual(result.rows[i].after, rows[i].after)
    }
  })
}

test('exact staging projects inserted, reordered and missing snapshots, preserving unchanged arrays and null', async t => {
  const {result, rows} = await report(t, {})
  assert.deepEqual(result.rows[0].before, [2, null, 5])
  assert.deepEqual(result.rows[0].after, [1, 4])
  assert.deepEqual(result.rows[1].before, [null, null, null])
  assert.equal(result.rows[1].after, null)
  assert.strictEqual(result.rows[2].before, rows[2].before)
  assert.strictEqual(result.rows[2].after, rows[2].after)
})
