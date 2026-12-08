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

for (const [label, status, body] of [
  ['forbidden', 403, {errors: []}], ['server error', 500, {errors: []}],
  ['missing docs', 200, {}], ['invalid docs', 200, {docs: {}}],
]) {
  test(`preview lesson discovery fails on ${label} instead of N/A`, async () => {
    const records = []
    let closed = false
    const response = (code, data) => ({ok:()=>code === 200, status:()=>code, json:async()=>data})
    const page = {
      goto:async()=>response(200, {}), fill:async()=>{}, click:async()=>{}, waitForURL:async()=>{},
      locator:()=>({innerText:async()=> 'Synthetic draft', count:async()=>1}),
      request:{get:async url=>url.includes('/lessons?') ? response(status,body) : response(200,{docs:[{id:7,title:'Synthetic draft',format:'video'}]})},
    }
    const browser = {newContext:async()=>({newPage:async()=>page,close:async()=>{closed=true}})}
    await assert.rejects(()=>runPreviewDrafts({browser, baseUrl:'http://127.0.0.1:33764', email:'synthetic@proof.invalid', password:'fixture', installNetworkGuard:async()=>{},record:row=>records.push(row),note:()=>{}}), /Lesson discovery/)
    assert.equal(closed,true)
    assert.ok(!records.some(row=>/N\/A/.test(row.detail)))
  })
}
