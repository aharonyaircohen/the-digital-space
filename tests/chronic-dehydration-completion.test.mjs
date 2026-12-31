import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {releaseChronicDehydration76OnPool, releaseKey} from '../deployment/release-chronic-dehydration-76.ts'

function environment(t, flags) {
  const saved = {...process.env}
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
    Object.assign(process.env, saved)
  })
  Object.assign(process.env, {APP_ENV: 'production', SERVER_URL: 'https://gameofcreation.tech',
    NEXT_PUBLIC_SERVER_URL: 'https://gameofcreation.tech', EMAIL_SENDING_ENABLED: flags, WAITLIST_CONVERSION_ENABLED: flags})
}

for (const complete of [true, false]) {
  test(`release completion=${complete} checks marker under lock before flag assertion or writes`, async t => {
    environment(t, 'true')
    const queries = []
    const db = {async query(sql, params) {
      queries.push(sql)
      if (sql.includes('FROM course_release_backups')) {
        assert.deepEqual(params, [releaseKey])
        return {rows: complete ? [{}] : []}
      }
      return {rows: []}
    }, release() {}}
    const result = releaseChronicDehydration76OnPool({connect: async () => db})
    if (complete) assert.equal(await result, 'already-applied')
    else await assert.rejects(result, {message: 'TASKS76_RELEASE_ENVIRONMENT_UNSAFE'})
    assert.ok(queries.findIndex(sql => sql.includes('pg_advisory_xact_lock')) < queries.findIndex(sql => sql.includes('FROM course_release_backups')))
    assert.equal(queries.some(sql => /INSERT|UPDATE|DELETE/.test(sql)), false)
    assert.equal(queries.at(-1), complete ? 'COMMIT' : 'ROLLBACK')
  })
}

test('incomplete release with safe flags continues into release validation', async t => {
  environment(t, 'false')
  let courseRead = false
  const db = {async query(sql) {
    if (sql.includes('FROM courses')) courseRead = true
    return {rows: []}
  }, release() {}}
  await assert.rejects(releaseChronicDehydration76OnPool({connect: async () => db}), {message: 'TASKS76_COURSE_MISSING_OR_DUPLICATE'})
  assert.equal(courseRead, true)
})

for (const [complete, flags, success] of [[true, 'true', true], [false, 'true', false], [false, 'false', true]]) {
  test(`production seed completion=${complete} flags=${flags} success=${success}`, t => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-completion-'))
    t.after(() => rmSync(dir, {recursive: true, force: true}))
    const entry = new URL('../deployment/seed-site.ts', import.meta.url)
    const release = new URL('../deployment/release-chronic-dehydration-76.ts', import.meta.url)
    const modules = {
      payload: `export async function getPayload(options) {
        if (!options.disableOnInit) throw Error('Expected production contract');
        return {db:{pool:{async query(sql,params){
          if(sql!=='SELECT 1 FROM course_release_backups WHERE release_key=$1'||params[0]!=='tasks76-prod-2026-12-28') throw Error('Unexpected query');
          return {rows:${complete ? '[{}]' : '[]'}};
        },async end(){console.log('POOL_CLOSED')}}},async destroy(){console.log('DESTROYED')}}
      }`,
      '../payload.config': 'export default {}',
      '../site/seed': `export async function seedSite(){console.log('CONTENT_SEEDED')}`,
      './seed-chronic-dehydration.ts': `export async function seedChronicDehydration(){console.log('CHRONIC_SEEDED');return {courses:0,lessons:0,enrollments:0,enrollment:'release-preserved'}}`,
      './release-chronic-dehydration-76.ts': `export {assertChronicDehydration76Environment,isChronicDehydration76Complete} from ${JSON.stringify(release.href)};
        export async function releaseChronicDehydration76(){console.log('RELEASE_CALLED')}`,
    }
    const urls = Object.fromEntries(Object.entries(modules).map(([name, text]) => [name, 'data:text/javascript,' + encodeURIComponent(text)]))
    const loader = join(dir, 'loader.mjs')
    writeFileSync(loader, `import {registerHooks} from 'node:module';const modules=${JSON.stringify(urls)};
      registerHooks({resolve(specifier,context,next){if(context.parentURL===${JSON.stringify(entry.href)}&&modules[specifier]) return {url:modules[specifier],shortCircuit:true};return next(specifier,context)}});`)
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(loader).href, entry.pathname], {
      encoding: 'utf8', timeout: 10000, env: {...process.env, RENDER: 'true', NODE_ENV: 'production', PAYLOAD_DROP_DATABASE: 'false', APP_ENV: 'production', SERVER_URL: 'https://gameofcreation.tech',
        NEXT_PUBLIC_SERVER_URL: 'https://gameofcreation.tech', EMAIL_SENDING_ENABLED: flags, WAITLIST_CONVERSION_ENABLED: flags},
    })
    assert.equal(result.error, undefined)
    assert.equal(result.status, success ? 0 : 1, result.stderr)
    assert.match(result.stdout, /DESTROYED/)
    assert.match(result.stdout, /POOL_CLOSED/)
    if (success) {
      assert.match(result.stdout, /CONTENT_SEEDED/)
      assert.match(result.stdout, /CHRONIC_SEEDED/)
      assert.match(result.stdout, /insert-if-missing complete/)
      assert.equal(result.stdout.includes('RELEASE_CALLED'), !complete)
    } else {
      assert.doesNotMatch(result.stdout, /CONTENT_SEEDED|CHRONIC_SEEDED|RELEASE_CALLED/)
      assert.equal(result.stderr.trim(), '[site-seed] failed; deployment halted phase=payload-init reason=unsafe-environment')
    }
  })
}
