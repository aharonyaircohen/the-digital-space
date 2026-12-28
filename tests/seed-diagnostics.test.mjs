import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {assertRestrictedRuntime, UnsafeCmsRuntimeError} from '../cms/runtime-role.ts'

const secret = 'postgresql://fixture:never-log-this@fixture.invalid/private-content'
const entry = new URL('../deployment/seed-site.ts', import.meta.url)
const guard = new URL('../cms/runtime-role.ts', import.meta.url)
function run(t, failure, message = secret) {
  const dir = mkdtempSync(join(tmpdir(), 'seed-diagnostics-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const modules = {
    payload: `export async function getPayload({config}) {
      await config.onInit();
      return {db:{pool:{async end(){console.log('POOL_CLOSED'); ${failure === 'pool' ? `throw Error(${JSON.stringify(secret)})` : ''}}}},
        async destroy(){console.log('PAYLOAD_DESTROYED'); ${failure === 'destroy' ? `throw Error(${JSON.stringify(secret)})` : ''}}};
    }`,
    './seed-environment.ts': 'export const deploySeedEnvironment=()=>"staging"',
    '../payload.config': `import {UnsafeCmsRuntimeError} from ${JSON.stringify(guard.href)};
      ${failure === 'config' ? `throw Error(${JSON.stringify(secret)});` : ''}
      export default {onInit:async()=>{
        console.log('ONINIT_RAN');
        ${failure === 'guard' ? 'throw new UnsafeCmsRuntimeError();' : ''}
        ${failure === 'init' ? `throw Error(${JSON.stringify(secret)});` : ''}
      }};`,
    '../site/seed': `export async function seedSite(){console.log('SEED_ENTERED');
      ${failure === 'seed' ? `throw Error(${JSON.stringify(message)});` : ''}}`,
  }
  const urls = Object.fromEntries(Object.entries(modules).map(([name, text]) => [name, 'data:text/javascript,' + encodeURIComponent(text)]))
  const loader = join(dir, 'loader.mjs')
  writeFileSync(loader, `import {registerHooks} from 'node:module';
    const modules=${JSON.stringify(urls)};
    registerHooks({resolve(specifier,context,next){
      if(context.parentURL===${JSON.stringify(entry.href)} && modules[specifier]) return {url:modules[specifier],shortCircuit:true};
      return next(specifier,context);
    }});`)
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(loader).href, entry.pathname], {
    encoding:'utf8', timeout:5000, env:{...process.env, APP_ENV:'staging'},
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 1, result.stderr)
  assert.doesNotMatch(result.stdout + result.stderr, /never-log-this|private-content|fixture.invalid|at getPayload|data:text/)
  return result
}

test('unsafe runtime capabilities use a typed error while preserving the rejection', async t => {
  const previous = process.env.ENFORCE_RESTRICTED_DB_ROLE
  t.after(() => {
    if (previous === undefined) delete process.env.ENFORCE_RESTRICTED_DB_ROLE
    else process.env.ENFORCE_RESTRICTED_DB_ROLE = previous
  })
  process.env.ENFORCE_RESTRICTED_DB_ROLE = 'true'
  for (const rows of [[], [{owns_functions:true}], [{ddl:true}], [{missing_guards:true}]]) {
    await assert.rejects(assertRestrictedRuntime({query:async()=>({rows})}), error =>
      error instanceof UnsafeCmsRuntimeError && /Unsafe CMS runtime database capability/.test(error.message))
  }
  await assertRestrictedRuntime({query:async()=>({rows:[{elevated:false, ddl:false, missing_guards:false}]})})
})

test('staging seed identifies runtime guard rejection at initialization before any content writes', t => {
  const result = run(t, 'guard')
  assert.equal(result.stderr.trim(), '[site-seed] failed; deployment halted phase=payload-init reason=unsafe-runtime')
  assert.match(result.stdout, /ONINIT_RAN/)
  assert.doesNotMatch(result.stdout, /SEED_ENTERED|insert-if-missing complete/)
})

for (const [failure, phase] of [['config','config-import'], ['init','payload-init'], ['seed','content-seed'], ['destroy','cleanup'], ['pool','cleanup']]) {
  test(`${failure} failure reports only its phase and static reason`, t => {
    const result = run(t, failure)
    assert.equal(result.stderr.trim(), `[site-seed] failed; deployment halted phase=${phase} reason=unavailable`)
    if (failure === 'config' || failure === 'init') assert.doesNotMatch(result.stdout, /SEED_ENTERED/)
    else {
      assert.match(result.stdout, /PAYLOAD_DESTROYED/)
      assert.match(result.stdout, /POOL_CLOSED/)
    }
  })
}


for (const [code, label] of [
  ['RELEASE_ENVIRONMENT_UNSAFE', 'unsafe-environment'],
  ['LESSON_POSITIONS_INVALID', 'lesson-positions-invalid'],
  ['COURSE_MISSING_OR_DUPLICATE', 'course-missing-or-duplicate'],
  ['COURSE_TITLE_DRIFT', 'course-title-drift'],
  ['WAITLIST_DUPLICATE', 'waitlist-duplicate'],
  ['WAITLIST_DRIFT', 'waitlist-drift'],
  ['WAITLIST_POLICY_DRIFT', 'waitlist-policy-drift'],
]) test(`release diagnostics allowlist ${code}`, t => {
  const result = run(t, 'seed', 'TASKS76_' + code)
  assert.equal(result.stderr.trim(), `[site-seed] failed; deployment halted phase=content-seed reason=${label}`)
})

for (const message of ['TASKS76_UNKNOWN', 'TASKS76_LESSON_POSITIONS_INVALID private-content',
  'private-content TASKS76_LESSON_POSITIONS_INVALID', 'constructor', '__proto__']) {
  test(`unknown release diagnostic stays unavailable: ${message}`, t => {
    const result = run(t, 'seed', message)
    assert.equal(result.stderr.trim(), '[site-seed] failed; deployment halted phase=content-seed reason=unavailable')
  })
}
