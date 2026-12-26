import {syncCourseId} from '../admin/course-reconciliation-validation.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {syncInput,syncSuccess,policyLabels} from '../offering/admin-sync-contract.ts'

test('canonical positive route IDs are validated before conversion',()=>{
  for(const id of ['1','2147483647'])assert.equal(syncCourseId(id),Number(id))
  for(const id of ['0','01','-1','+1',' 1','1 ','1e2','1.0','2147483648','999999999999999999',1,[],{},null,undefined])assert.throws(()=>syncCourseId(id),e=>e.status===400)
})
test('sync contract rejects client evidence, flags, roles, malformed slugs and versions',()=>{
  const valid={slug:'synthetic-course',expectedVersion:'a'.repeat(64)}
  assert.deepEqual(syncInput.parse(valid),valid)
  for(const key of ['role','actor','sql','priceMinor','mode','hashes','reconciled'])assert.equal(syncInput.safeParse({...valid,[key]:'x'}).success,false)
  for(const slug of ['','123','UPPER','a--b','-a','a-','עברית','a'.repeat(101)])assert.equal(syncInput.safeParse({...valid,slug}).success,false)
  for(const expectedVersion of ['a','x'.repeat(64),'A'.repeat(64),'a'.repeat(65),null,[]])assert.equal(syncInput.safeParse({...valid,expectedVersion}).success,false)
})
test('status labels distinguish policy, offering and a real no-op',()=>{
  assert.equal(policyLabels.waitlist,'Waitlist')
  assert.equal(syncSuccess(false),'Already synchronized. No changes were needed.')
  assert.equal(syncSuccess(true),'Offering and waitlist synchronized.')
})
test('schema-invalid Admin requests return 422 with sanitized English feedback',async()=>{
  const {handleCourseReconciliation}=await import('../admin/course-reconciliation-endpoints.ts')
  const keys=['APP_ENV','SERVER_URL','WAITLIST_ORIGIN','WAITLIST_RATE_SECRET']
  const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]))
  Object.assign(process.env,{APP_ENV:'local',SERVER_URL:'http://127.0.0.1:8871',WAITLIST_ORIGIN:'http://127.0.0.1:8871',WAITLIST_RATE_SECRET:'synthetic-admin-validation-unit-secret'})
  const queries=[]
  const connection={query:async(sql)=>{queries.push(sql);return {rows:[{count:1}]}},release(){}}
  try {
    const valid={slug:'synthetic-course',expectedVersion:'a'.repeat(64)}
    for(const input of [{...valid,role:'admin'},{...valid,slug:'123'},{...valid,expectedVersion:'bad'}]) {
      const request=new Request('http://127.0.0.1:8871/admin/api/course-reconciliation/1',{method:'POST',headers:{'Content-Type':'application/json',Origin:process.env.SERVER_URL,'Sec-Fetch-Site':'same-origin'},body:JSON.stringify(input)})
      Object.assign(request,{user:{id:1,role:'admin',disabled:false},routeParams:{id:'1'},payload:{db:{pool:{connect:async()=>connection}}}})
      const response=await handleCourseReconciliation(request,'post')
      assert.equal(response.status,422)
      const value=await response.json()
      assert.equal(value.code,'invalid_input');assert.equal(value.ok,false)
      assert.doesNotMatch(value.message,/[\u0590-\u05ff]/)
    }
    assert.equal(queries.some(sql=>/UPDATE courses|INSERT INTO course_registration_policies/.test(sql)),false)
  } finally {for(const key of keys)if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key]}
})

test('restored custom Admin JSX keeps static chrome English without inspecting record data',async()=>{
  const {readdir,readFile}=await import('node:fs/promises')
  const {default:ts}=await import('typescript')
  const directory=new URL('../app/(payload)/admin/_components/',import.meta.url)
  const violations=[]
  for(const file of await readdir(directory)) {
    if(!file.endsWith('.tsx'))continue
    const source=ts.createSourceFile(file,await readFile(new URL(file,directory),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
    function inspect(node) {
      if(ts.isJsxText(node)&&/[\u0590-\u05ff]/.test(node.text))violations.push(file+': static Hebrew JSX text')
      if(ts.isJsxAttribute(node)&&node.initializer&&ts.isStringLiteral(node.initializer)&&/[\u0590-\u05ff]/.test(node.initializer.text))violations.push(file+': Hebrew chrome attribute '+node.name.getText(source))
      ts.forEachChild(node,inspect)
    }
    inspect(source)
  }
  assert.deepEqual(violations,[])
})

test('shared reconciliation evidence enforces the explicit-null decision table',async()=>{
 const {reconciliationEvidence:decide}=await import('../offering/reconciliation-evidence.ts')
 const hashes={verification:'a'.repeat(64),landing:'b'.repeat(64),journey:'c'.repeat(64)}
 const manifest={courseId:1,actor:'Reviewer',approvalReference:'review',hashes,priceMinor:52000,growPageId:'page',growPageUrl:'https://pay.grow.link/test',effectiveConfig:{nested:{a:1,b:2}},policy:'intentRequired'}
 const reviewed={id:'1',manifest}
 const journal={prices:{verification:null},hashes}
 const run=(j=journal,c=manifest,r=reviewed,reconciled=false,admin=false)=>decide(1,reconciled,j,c,r,admin)
 assert.equal(run().ok,true)
 assert.equal(run({...journal,reconciliation:{}}).reason,'repeat')
 assert.equal(run(null).code,'evidence_required')
 assert.equal(run(journal,manifest,null).code,'evidence_required')
 assert.equal(run(journal,manifest,reviewed,true).code,'evidence_conflict')
 for(const prices of [null,[],1,false,{}, {verification:undefined},...['','abc',-1,{},[],false].map(verification=>({verification}))])assert.equal(run({...journal,prices}).code,'evidence_conflict')
 for(const container of [null,[],1,{},undefined,...Object.keys(hashes).map(key=>({...hashes,[key]:'d'.repeat(64)}))])assert.equal(run({...journal,hashes:container}).code,'evidence_conflict')
 for(const value of ['0',0,'520.00','1.00']) {
  assert.equal(run({...journal,prices:{verification:value}},manifest,null).ok,true)
  assert.equal(run({...journal,prices:{verification:value}},manifest,null,false,true).code,'evidence_required')
 }
 for(const candidate of [{...manifest,priceMinor:0},{...manifest,policy:'bad'},{...manifest,priceMinor:1},{...manifest,actor:'Other'},{...manifest,extra:true}])assert.equal(run(journal,candidate).code,'evidence_conflict')
 assert.equal(run(journal,{...manifest,effectiveConfig:{nested:{b:2,a:1}},hashes:{journey:hashes.journey,landing:hashes.landing,verification:hashes.verification}}).ok,true)
})
