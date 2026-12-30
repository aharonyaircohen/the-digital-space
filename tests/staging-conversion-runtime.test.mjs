import test from 'node:test'
import assert from 'node:assert/strict'
import {bootstrapRequested,provisionRuntime,stagingRuntimeEnvironment} from '../deployment/staging-conversion-runtime.mjs'
const allowed={STAGING_CONVERSION_RUNTIME_BOOTSTRAP:'true',APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',EMAIL_SENDING_ENABLED:'false',WAITLIST_CONVERSION_ENABLED:'true',MASA_JOURNEY_ENABLED:'true',PAYMENT_SIMULATION_ENABLED:'false',PAYLOAD_SECRET:'synthetic-secret-at-least-32-characters'}
test('runtime provisioning is off by default and limited to named synthetic Staging',()=>{
 assert.equal(bootstrapRequested({}),false)
 assert.equal(bootstrapRequested(allowed),true)
 for(const change of [{APP_ENV:'production'},{RENDER_SERVICE_ID:'other'},{EMAIL_SENDING_ENABLED:'true'},{PAYMENT_SIMULATION_ENABLED:'true'},{MASA_JOURNEY_ENABLED:'false'},{WAITLIST_CONVERSION_ENABLED:'false'},{PAYLOAD_SECRET:''}])assert.throws(()=>bootstrapRequested({...allowed,...change}),/refused/)
})
test('runtime provisioning never takes over unrelated roles or commits a failed attempt',async()=>{
 const calls=[]
 const query=async sql=>{calls.push(sql);return {rows:sql.includes('pg_roles')?[{marker:'not-ours'}]:[]}}
 await assert.rejects(()=>provisionRuntime({connect:async()=>({query,release(){}})},'synthetic'),/ownership marker/)
 assert.equal(calls.at(-1),'ROLLBACK')
 assert.ok(!calls.some(sql=>sql.startsWith('GRANT')||sql.startsWith('CREATE ROLE')))
})

test('wrapper strips migration credentials without changing normal runtime identity or caller env',async()=>{
 const env={DATABASE_URL:'postgres://runtime:synthetic@127.0.0.1/proof',MIGRATION_DATABASE_URL:'postgres://owner:synthetic@127.0.0.1/proof'}
 const child=await stagingRuntimeEnvironment(env)
 assert.equal(child.DATABASE_URL,env.DATABASE_URL)
 assert.equal(child.MIGRATION_DATABASE_URL,undefined)
 assert.ok(env.MIGRATION_DATABASE_URL)
})
