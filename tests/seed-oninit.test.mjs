import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'

for (const mode of ['staging', 'production']) test(`${mode} seed preserves its initialization contract`, t => {
  const dir = mkdtempSync(join(tmpdir(), 'seed-oninit-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const entry = new URL('../deployment/seed-site.ts', import.meta.url)
  const payload = `export async function getPayload(args){
    if (!args.disableOnInit) { await args.config.onInit?.({db:{pool:{}}}); console.log('ONINIT_RAN'); }
    console.log('DISABLED=' + ('disableOnInit' in args));
    return {db:{pool:{async end(){console.log('POOL_CLOSED')}}}, async destroy(){console.log('PAYLOAD_DESTROYED')}};
  }`
  const modules = {
    payload,
    './seed-environment.ts': 'export const deploySeedEnvironment=()=> process.env.APP_ENV',
    '../payload.config': 'export default {onInit: async()=>{}}',
    './seed-chronic-dehydration.ts': 'export async function seedChronicDehydration(){console.log("COURSE_SEEDED"); return {courses:1,lessons:10,enrollments:0,enrollment:"missing-user"}}',
    './release-chronic-dehydration-76.ts': 'export async function isChronicDehydration76Complete(){return false}; export function assertChronicDehydration76Environment(){}; export async function releaseChronicDehydration76(){console.log("COURSE_RELEASED")}',
    '../site/seed': 'export async function seedSite(){console.log("SEEDED")}',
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
    encoding: 'utf8', timeout: 5000,
    env: {...process.env, APP_ENV: mode, RENDER: 'true', NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://runtime:runtimesecret@127.0.0.1:5432/appdb'},
  })
  assert.equal(result.error, undefined, result.stderr)
  assert.equal(result.status, 0, result.stderr)
  if (mode === 'staging') {
    assert.match(result.stdout, /ONINIT_RAN/)
    assert.match(result.stdout, /DISABLED=false/, 'staging seed must not disable onInit')
  } else {
    assert.doesNotMatch(result.stdout, /ONINIT_RAN/)
    assert.match(result.stdout, /DISABLED=true/, 'production initialization stays unchanged')
  }
  assert.match(result.stdout, /SEEDED/)
  if (mode === 'production') {
    assert.match(result.stdout, /COURSE_SEEDED/)
    assert.ok(result.stdout.indexOf('COURSE_SEEDED') > result.stdout.indexOf('SEEDED'))
    assert.match(result.stdout, /COURSE_RELEASED/)
    assert.ok(result.stdout.indexOf('COURSE_RELEASED') > result.stdout.indexOf('COURSE_SEEDED'))
    assert.ok(result.stdout.indexOf('PAYLOAD_DESTROYED') > result.stdout.indexOf('COURSE_SEEDED'))
  } else assert.doesNotMatch(result.stdout, /COURSE_SEEDED/)
  assert.ok(result.stdout.indexOf('POOL_CLOSED') > result.stdout.indexOf('PAYLOAD_DESTROYED'))
})
