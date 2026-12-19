import {mediaStoragePlugin} from '../storage/s3.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {lifecycleChange, referencesMedia, publicMedia} from '../cms/lifecycle.ts'
import {enabledAdmin} from '../cms/admin.ts'
import {SiteArticleMedia} from '../site/articles.ts'
import {assertRestrictedRuntime} from '../cms/runtime-role.ts'

const admin={id: 77, role:'admin',disabled:false}
const media={id:9,filename:'retained-fixture.png'}
const payload={find:async () => ({docs:[]})}
for (const [name, doc] of Object.entries({hero:{hero:9},assets:{assets:{'./x.png':9}},html:{body:`<img src="/${media.filename}">`},catalog:{catalog:{image:`https://images.unsplash.com/${media.filename}`}},sections:{sections:[{entries:[{image:`/${media.filename}`}]}]},lexical:{body:{root:{children:[{type:'upload',relationTo:'site-article-media',value:{id:9}}]}}}})) {
  test(`reference inventory recognizes ${name}`,()=>assert.equal(referencesMedia(doc,'site-article-media',media),true))
}
test('shared admin predicate rejects disabled and non-admin sessions',()=>{
 assert.equal(enabledAdmin({user:{...admin,disabled:true}}),false)
 assert.equal(enabledAdmin({user:{...admin,role:'learner'}}),false)
 assert.equal(enabledAdmin({user:admin}),true)
})
test('restored course remains paused and requires a later enabled-admin edit',async()=>{
 const hook=lifecycleChange('courses')
 const originalDoc={id:1,state:'published',archivedAt:'2026-12-01',registrationPaused:true}
 const data=await hook({operation:'update',data:{archivedAt:null,registrationPaused:false},originalDoc,req:{user:admin,payload}})
 assert.equal(data.registrationPaused,true);assert.equal(data.state,'published')
 const reopened=await hook({operation:'update',data:{registrationPaused:false},originalDoc:{...originalDoc,archivedAt:null},req:{user:admin,payload}})
 assert.equal(reopened.registrationPaused,false)
 await assert.rejects(hook({operation:'update',data:{registrationPaused:false},originalDoc,req:{user:{...admin,disabled:true},payload}}),/Administrator/)
})
test('restored media remains unlisted and provenance cannot be edited',async()=>{
 const hook=lifecycleChange('site-article-media')
 const originalDoc={...media,archivedAt:'2026-12-01',sourceKey:'seed-fixture',sourceHash:'seed-hash'}
 const data=await hook({operation:'update',data:{archivedAt:null,unlisted:false},originalDoc,req:{user:admin,payload}})
 assert.equal(data.unlisted,true)
 assert.notEqual(data.sourceHash,null)
 await assert.rejects(hook({operation:'update',data:{sourceKey:'changed'},originalDoc,req:{user:admin,payload}}),/immutable/)
 assert.deepEqual(SiteArticleMedia.access.read({req:{}}),publicMedia)
})
test('unchanged JSON draft reference is checked on publication',async()=>{
 let lookups=0
 const req={user:admin,payload:{find:async({collection})=>{lookups++;return {docs:collection==='site-article-media'?[{...media,archivedAt:'2026-12-01'}]:[]}}}}
 await assert.rejects(lifecycleChange('site-articles')({operation:'update',data:{_status:'published'},originalDoc:{id:1,_status:'draft',assets:{'./x.png':9}},req}),/Archived media/)
 assert.equal(lookups,2)
})
test('runtime preflight rejects every unsafe capability and missing evidence',async t=>{
  const previous = process.env.ENFORCE_RESTRICTED_DB_ROLE
  t.after(() => {
    if (previous === undefined) delete process.env.ENFORCE_RESTRICTED_DB_ROLE
    else process.env.ENFORCE_RESTRICTED_DB_ROLE = previous
  })
  process.env.ENFORCE_RESTRICTED_DB_ROLE = 'true'
 for(const field of ['elevated','owns_or_truncates','owns_functions','ddl','audit_write','byte_write','missing_guards']) await assert.rejects(assertRestrictedRuntime({query:async()=>({rows:[{[field]:true}]})}),/Unsafe CMS/)
 await assertRestrictedRuntime({query:async()=>({rows:[{elevated:false,ddl:false}]})})
})

test('database/local and R2 plugins preserve the public archive/unlisted access gate and uncached delivery',async()=>{
 for(const storage of [{kind:'disk',directory:'/disposable-fixture'}, {kind:'r2',bucket:'fixture-bucket',endpoint:'http://127.0.0.1:9',accessKeyId:'fixture',secretAccessKey:'fixture'}]) {
   const config=await mediaStoragePlugin(storage)({collections:[{...SiteArticleMedia,fields:[...SiteArticleMedia.fields]}]})
   const collection=config.collections[0]
   assert.deepEqual(collection.access.read({req:{}}),publicMedia)
   assert.equal(collection.access.create({req:{user:{...admin,disabled:true}}}),false)
   assert.equal(collection.upload.handlers.length,1)
   const headers=collection.upload.modifyResponseHeaders({headers:new Headers()})
   assert.equal(headers.get('Cache-Control'),'no-store')
   if(storage.kind==='r2') assert.equal(collection.upload.disableLocalStorage,true)
 }
})
