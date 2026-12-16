import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'

test('staging bootstrap closes its database pool and exits before the HTTP listener starts', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bootstrap-exit-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const entry = new URL('../staging/bootstrap.ts', import.meta.url)
  const payload = `import net from 'node:net';
    export async function getPayload() {
      const server=net.createServer(); await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      return {db:{pool:{async end(){await new Promise(resolve=>server.close(resolve)); console.log('POOL_CLOSED')}}},
        async destroy(){console.log('PAYLOAD_DESTROYED')},
        async find({where}){return {docs:[{id:1,role:where.email.equals.includes('admin')?'admin':'learner'}]}}};
    }`
  const modules = {
    payload,
    '../payload.config': 'export default {}',
    './environment': 'export const isRenderStaging=()=>true',
    './bootstrap-synthetic-courses': 'export const bootstrapSyntheticCourses=async()=>{}',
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
    encoding:'utf8', timeout:3000,
    env:{...process.env, STAGING_ADMIN_PASSWORD:'a'.repeat(48), STAGING_VIEWER_PASSWORD:'b'.repeat(48), EMAIL_SENDING_ENABLED:'false'},
  })
  assert.equal(result.error, undefined, 'bootstrap must release the live socket instead of hanging')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Staging bootstrap ready/)
  assert.ok(result.stdout.indexOf('POOL_CLOSED') > result.stdout.indexOf('PAYLOAD_DESTROYED'), 'close the retained pool after Payload teardown')
})
