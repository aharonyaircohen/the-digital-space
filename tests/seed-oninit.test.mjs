import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'

test('deployment seed runs onInit and does not disable the restricted-runtime guard', t => {
  const dir = mkdtempSync(join(tmpdir(), 'seed-oninit-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const entry = new URL('../deployment/seed-site.ts', import.meta.url)
  const payload = `export async function getPayload(args){
    if (!args.disableOnInit) await args.config.onInit?.({db:{pool:{}}});
    console.log('ONINIT_RAN');
    console.log('DISABLED=' + ('disableOnInit' in args));
    return {db:{pool:{async end(){console.log('POOL_CLOSED')}}}, async destroy(){console.log('PAYLOAD_DESTROYED')}};
  }`
  const modules = {
    payload,
    './seed-environment.ts': 'export const deploySeedEnvironment=()=> "staging"',
    '../payload.config': 'export default {onInit: async()=>{}}',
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
    env: {...process.env, APP_ENV: 'staging', RENDER: 'true', NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://runtime:runtimesecret@127.0.0.1:5432/appdb'},
  })
  assert.equal(result.error, undefined, result.stderr)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /ONINIT_RAN/)
  assert.match(result.stdout, /DISABLED=false/, 'seed must not pass disableOnInit')
  assert.match(result.stdout, /SEEDED/)
  assert.ok(result.stdout.indexOf('POOL_CLOSED') > result.stdout.indexOf('PAYLOAD_DESTROYED'))
})
