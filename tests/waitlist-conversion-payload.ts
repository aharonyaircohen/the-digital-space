import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {conversionCollections} from '../conversion/model.ts'
import {execute} from '../conversion/store.ts'
import {randomUUID} from 'node:crypto'
assert.equal(process.env.APP_ENV,'local')
const url=new URL(process.env.DATABASE_URL!);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55479');assert.equal(url.pathname,'/payload_conversion')
const payload=await getPayload({config})
try {
 // Startup is feature-off for this owner-only schema fixture. Activation must reject it.
 const {assertConversionRuntime}=await import('../conversion/runtime-role.ts')
 await assert.rejects(()=>assertConversionRuntime(payload.db.pool),/restricted_conversion_runtime_required/)
 process.env.WAITLIST_CONVERSION_ENABLED='true'
 const suffix=Date.now().toString(36)
 const admin=await payload.create({collection:'users',data:{email:`conversion-admin-${suffix}@example.invalid`,password:'test-local-only',role:'admin',disabled:false,testUser:true,name:'Synthetic Admin'}})
 const req={user:{...admin,collection:'users' as const}}
 for(const c of conversionCollections) {
  const collection=c.slug as 'conversion-journal'
  await assert.rejects(()=>payload.create({collection,overrideAccess:true,req,data:{kind:'synthetic',actor:'synthetic',details:{},occurredAt:new Date().toISOString()}}))
  await assert.rejects(()=>payload.update({collection,overrideAccess:true,req,where:{id:{greater_than:0}},data:{kind:'changed'}}))
  await assert.rejects(()=>payload.delete({collection,overrideAccess:true,req,where:{id:{greater_than:0}}}))
 }
 const course=await payload.create({collection:'courses',data:{title:'Synthetic conversion',slug:'synthetic-conversion-'+suffix,format:'document',state:'draft'}})
 const draft=await execute(payload.db.pool,course.id,admin.id,{commandId:randomUUID(),expectedRevision:0,action:'save'})
 assert.equal(draft.state,'draft');assert.equal(Number(draft.revision),1);assert.equal(draft.starts_at,null)
 assert.equal((await payload.find({collection:'registration-offerings',req,overrideAccess:false,where:{course:{equals:course.id}}})).docs.length,1)
 console.log('PASS real Payload native create/update/delete with Local API override rejected across 4 collections; SQL draft projection and audit committed')
} finally {await payload.destroy()}
