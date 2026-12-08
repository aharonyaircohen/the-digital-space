import assert from 'node:assert/strict'
import test from 'node:test'
import {runPreviewDrafts} from '../ops/qa/preview-drafts.cjs'
test('no-grant target reports explicit N/A and closes its guarded context', async () => {
  const records = []
  let guarded = false
  let closed = false
  const page = {goto:async()=>{},fill:async()=>{},click:async()=>{},waitForURL:async()=>{},request:{get:async()=>({ok:()=>false,status:()=>403})}}
  const browser = {newContext:async()=>({newPage:async()=>page,close:async()=>{closed=true}})}
  const result = await runPreviewDrafts({browser, baseUrl:'http://127.0.0.1:33764', email:'synthetic@proof.invalid', password:'fixture', installNetworkGuard:async()=>{guarded=true},record:row=>records.push(row),note:()=>{}})
  assert.equal(guarded,true)
  assert.equal(closed,true)
  assert.equal(result.skipped,true)
  assert.match(result.reason,/no readable draft enrollment/)
  assert.match(records[0].detail,/N\/A\/skip:/)
})
