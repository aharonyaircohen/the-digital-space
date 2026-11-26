import { test } from 'node:test'
import assert from 'node:assert/strict'

const base = new URL('../staging/environment.ts',import.meta.url)
const keys=['NODE_ENV','RENDER','PAYLOAD_RENDER_STAGING','RENDER_EXTERNAL_HOSTNAME','PAYLOAD_MEDIA_DIR','PAYLOAD_LOCAL_BENCHMARK']
const render={NODE_ENV:'production',RENDER:'true',PAYLOAD_RENDER_STAGING:'1',RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com',PAYLOAD_MEDIA_DIR:'/tmp/test-media'}
const local={NODE_ENV:'development'}
const internal='postgres://dpg-example-internal/synthetic'
const loopback='postgres://127.0.0.1:55555/synthetic'
let modules=0
async function withConfig(state,verify) {
  const previous=keys.map(k=>[k,process.env[k]])
  const put=(k,v)=>{if(v===undefined)delete process.env[k]; else process.env[k]=v}
  try {
    for(const k of keys)put(k,state[k])
    const url=new URL(base)
    url.searchParams.set('case',String(++modules))
    await verify(await import(url.href))
  } finally {
    for(const [k,v] of previous)put(k,v)
  }
}

test('Render staging accepts internal PostgreSQL and disables only native bootstrap and password workflows',async()=>{
  await withConfig(render,({validateConnection,renderBootstrapAllowed,isRenderStaging})=>{
    assert.equal(isRenderStaging(),true)
    assert.equal(validateConnection(internal),'https://tdspace.onrender.com')
    for(const route of ['first-register','create-first-user','forgot-password','reset-password']) {
      assert.equal(renderBootstrapAllowed(['users',route]),false,route)
    }
    assert.equal(renderBootstrapAllowed(['USERS','RESET-PASSWORD']),false)
    assert.equal(renderBootstrapAllowed(['users','login']),true)
    assert.equal(renderBootstrapAllowed(),true)
    assert.throws(()=>validateConnection('postgres://example.invalid/synthetic'),/internal Render Postgres URL/)
    assert.throws(()=>validateConnection('https://dpg-example-internal/synthetic'),/internal Render Postgres URL/)
  })
})
test('rejects partially enabled staging, bad media setting, and unapproved production DB context',async()=>{
  for(const options of [{RENDER:undefined},{RENDER_EXTERNAL_HOSTNAME:'example.invalid'}]) {
    await withConfig({...render,...options},({validateConnection})=>assert.throws(()=>validateConnection(internal),/internal Render Postgres URL/))
  }
  await withConfig({...render,PAYLOAD_MEDIA_DIR:'/outside-temp'},({validateConnection})=>assert.throws(()=>validateConnection(internal),/dedicated/))
  await withConfig({NODE_ENV:'production'},({validateConnection,isRenderStaging})=>{
    assert.equal(isRenderStaging(),false)
    assert.throws(()=>validateConnection(loopback),/explicit local benchmark/)
  })
})
test('local native auth remains available with loopback DB and explicit production benchmark only',async()=>{
  for(const env of [local,{NODE_ENV:'production',PAYLOAD_LOCAL_BENCHMARK:'1'}]) {
    await withConfig(env,({validateConnection,renderBootstrapAllowed})=>{
      assert.equal(validateConnection(loopback),undefined)
      assert.equal(renderBootstrapAllowed(['users','first-register']),true)
      assert.throws(()=>validateConnection('postgres://example.invalid/synthetic'),/IPv4 loopback/)
    })
  }
})
