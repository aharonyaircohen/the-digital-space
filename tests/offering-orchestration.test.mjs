import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'

// Keep experimental module mocking confined to this child, never production.
test('offering checkout and authenticated receipt orchestration with test-only provider seam',()=>{
 const env={...process.env,EMAIL_SENDING_ENABLED:'false',GROW_ENABLED:'false',OFFERING_CHECKOUT_CLOSED:'false'}
 // A nested test runner must not inherit the parent's worker context.
 delete env.NODE_TEST_CONTEXT
 const result=spawnSync(process.execPath,['--experimental-test-module-mocks','--test',new URL('./helpers/offering-orchestration.mjs',import.meta.url).pathname],{
  encoding:'utf8',timeout:90000,env,
 })
 assert.equal(result.error,undefined)
 assert.equal(result.status,0,result.stdout+result.stderr)
 assert.match(result.stdout,/(?:tests|pass) 14\b/,'child must actually execute its assertions')
})
