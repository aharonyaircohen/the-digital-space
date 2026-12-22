import {englishAdminPatch} from '../admin/english-patch.ts'
import {syncCourseId} from '../admin/course-reconciliation-validation.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {syncInput,syncSuccess,policyLabels} from '../offering/admin-sync-contract.ts'
import {englishAdminCollections} from '../admin/english-presentation.ts'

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
test('Admin presentation preserves original config and public values while replacing multilingual editors',()=>{
  const source={slug:'courses',labels:{singular:'קורס',plural:'קורסים'},admin:{useAsTitle:'title'},fields:[{name:'title',type:'text',label:'כותרת'},{name:'state',type:'select',options:[{label:'טיוטה',value:'draft'}]},{name:'courseReconciliation',type:'ui'}]}
  const result=englishAdminCollections([source])[0]
  assert.equal(source.fields[0].label,'כותרת')
  assert.equal(result.admin.useAsTitle,'id')
  assert.equal(result.fields[0].label,'Title')
  assert.match(result.fields[0].admin.components.Field,/#EnglishContentPlaceholder$/)
  assert.equal(result.fields[1].options[0].label,'Draft')
  assert.match(result.fields[2].admin.components.Field,/#CourseReconciliation$/)
  const operational=englishAdminCollections([{slug:'courses',fields:[{name:'slug',type:'text'}]}])[0]
  assert.match(operational.fields[0].admin.components.Field,/#EnglishOperationalText$/)
  assert.doesNotMatch(JSON.stringify(result),/[\u0590-\u05ff]/)
})

test('native settings save removes protected root and nested content while preserving operational changes',()=>{
 const fields=[{name:'title',type:'text',admin:{custom:{englishAdminContent:true}}},{name:'slug',type:'text',admin:{custom:{englishOperationalText:true}}},{name:'landing',type:'group',fields:[{name:'lead',type:'text',admin:{custom:{englishAdminContent:true}}},{name:'enabled',type:'checkbox'}]},{name:'items',type:'array',admin:{custom:{englishAdminContent:true}}}]
 const input={title:'תוכן שמור',slug:'synthetic-course',landing:{lead:'תוכן שמור',enabled:true},items:[{title:'תוכן'}],registrationPaused:true}
 const serialized=JSON.parse(JSON.stringify({...input,...englishAdminPatch(fields,input)}))
 assert.deepEqual(serialized,{slug:'synthetic-course',landing:{enabled:true},registrationPaused:true})
 assert.equal(input.title,'תוכן שמור')
})
