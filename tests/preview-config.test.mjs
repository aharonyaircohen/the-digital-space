import { test } from 'node:test'
import assert from 'node:assert/strict'
import { learnerPrivatePreviewEnabled, learnerPublicPreviewEnabled } from '../app/(learner)/_components/preview-config.ts'

const vars=['NODE_ENV','RENDER','PAYLOAD_RENDER_STAGING','TDSPACE_LOCAL_PUBLIC_PREVIEW','RENDER_SERVICE_ID','RENDER_EXTERNAL_HOSTNAME']
const demo='tdspace.onrender.com'
const hosted={
  NODE_ENV:'production', RENDER:'true', PAYLOAD_RENDER_STAGING:'1',
  RENDER_SERVICE_ID:'srv-dc3itaq9lscs73b26tl0',RENDER_EXTERNAL_HOSTNAME:demo,
}
const local={NODE_ENV:'development',TDSPACE_LOCAL_PUBLIC_PREVIEW:'1'}
function matching(values,host) {
  const prior=vars.map(k=>[k,process.env[k]])
  const assign=(key,value)=>{if(value===undefined)delete process.env[key];else process.env[key]=value}
  try {
    for(const key of vars)assign(key,values[key])
    return [learnerPrivatePreviewEnabled(host),learnerPublicPreviewEnabled(host)]
  } finally {
    for(const [key,value] of prior)assign(key,value)
  }
}

test('private preview gate binds exact hosted request and service; public remains off',()=>{
  assert.deepEqual(matching(hosted,demo),[true,false])
  assert.deepEqual(matching({...hosted,TDSPACE_LOCAL_PUBLIC_PREVIEW:'1'},demo),[true,false])
  for(const [key,value] of [
    ['RENDER',undefined],['PAYLOAD_RENDER_STAGING','0'],
    ['RENDER_SERVICE_ID','unrelated-demo'],['RENDER_EXTERNAL_HOSTNAME','unrelated.example.invalid'],
  ]) assert.deepEqual(matching({...hosted,[key]:value},demo),[false,false],key)
  for(const host of [null,'127.0.0.1:8960','unrelated.example.invalid']) {
    assert.deepEqual(matching(hosted,host),[false,false])
  }
})
test('local preview requires explicit dev opt-in and a loopback Host, never hosted or default',()=>{
  for(const host of ['127.0.0.1:8960','localhost','[::1]:8960']) assert.deepEqual(matching(local,host),[true,true])
  for(const host of [null,demo,'unrelated.example.invalid']) assert.deepEqual(matching(local,host),[false,false])
  for(const [key,value] of [['NODE_ENV','production'],['TDSPACE_LOCAL_PUBLIC_PREVIEW',undefined],['RENDER','true'],['PAYLOAD_RENDER_STAGING','1']]) {
    assert.deepEqual(matching({...local,[key]:value},'127.0.0.1:8960'),[false,false],key)
  }
})
