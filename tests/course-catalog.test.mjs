import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readCatalogEntries} from '../site/catalog.ts'
import {catalogMetadataSeed} from '../site/seed.ts'
import {catalogFields} from '../site/collections.ts'
import {hasForbiddenCopy,forbiddenWords} from '../site/validation.ts'

test('catalog display is independent of course publication with safe projection', async () => {
 let query
 const entries=await readCatalogEntries({find:async args=>{query=args;return {docs:catalogMetadataSeed.map(catalog=>({catalog}))}}})
 assert.equal(query.collection,'courses')
 assert.equal(query.overrideAccess,true)
 assert.equal(query.depth,0)
 assert.equal(query.pagination,false)
 assert.deepEqual(query.select,{catalog:true,slug:true,commerce:true,landing:true,schedule:true,registrationPaused:true,interestFormOpen:true,archivedAt:true})
 assert.deepEqual(query.where,{and: [{'catalog.display':{in:['open','comingSoon']}}, {archivedAt: {exists: false}}]})
 assert.equal(entries.length,2)
 assert.deepEqual(entries.map(c=>c.status),['open','upcoming'])
 assert.equal(entries[0].formatLabel,'7 ערבים חיים · אונליין')
 assert.equal(entries[0].href,'/courses/masa-banishima')
 assert.equal(entries[1].href,'/courses/chronic-dehydration/enroll')
 assert.equal(entries[1].formatLabel,'סדרה דיגיטלית')
 assert.equal('id' in entries[0],false)
})

test('empty or incomplete Course metadata produces no fallback static cards',async()=>{
 for(const field of ['title','description','href','image','formatLabel','statusLabel','buttonLabel','display']) {
  const entry={...catalogMetadataSeed[0],[field]:null}
  assert.deepEqual(await readCatalogEntries({find:async()=>({docs:[{catalog:entry}]})}),[])
 }
 assert.deepEqual(await readCatalogEntries({find:async()=>({docs:[]})}),[])
 const renderer=readFileSync(new URL('../site/renderer.tsx',import.meta.url),'utf8')
 assert.doesNotMatch(renderer,/entries:\s*\[\s*\.\.\./)
})

test('temporary Course metadata follows copy restrictions, image credits and updates mechanism',()=>{
 assert.equal(hasForbiddenCopy(catalogMetadataSeed),false)
 for(const course of catalogMetadataSeed)assert.ok(course.imageCredit)
 const fields=catalogFields[0].fields
 for(const name of ['title','description','formatLabel','statusLabel','buttonLabel','imageAlt','imageCredit']) {
  const field=fields.find(f=>f.name===name)
  for(const word of forbiddenWords)assert.notEqual(field.validate(word),true)
 }
})

test('catalog schema migration adds optional columns and never mutates course rows',()=>{
 const sql=readFileSync(new URL('../migrations/20261215_200000_course_catalog.ts',import.meta.url),'utf8').split('export async function down')[0]
 assert.doesNotMatch(sql,/\b(?:UPDATE|DELETE|TRUNCATE|DROP|INSERT)\b/i)
 assert.equal((sql.match(/ADD COLUMN/g)||[]).length,5)
 const seed=readFileSync(new URL('../site/seed.ts',import.meta.url),'utf8')
 assert.doesNotMatch(seed,/payload.update\(\{collection:\s*['"]courses['"]/, 'Seed never updates existing Course rows')
})


test('public shell passes only projected navigation identity to client header',()=>{
 const renderer=readFileSync(new URL('../site/renderer.tsx',import.meta.url),'utf8')
 assert.doesNotMatch(renderer, /<SiteHeader|<SiteFooter/)
 const layout=readFileSync(new URL('../app/(learner)/layout.tsx',import.meta.url),'utf8')
 assert.match(layout, /<SiteShell>/)
 const shell=readFileSync(new URL('../app/(learner)/_components/site-shell.tsx',import.meta.url),'utf8')
 assert.match(shell, /user=\{learner\?\.user\}/)
 const data=readFileSync(new URL('../app/(learner)/_components/learner-data.ts',import.meta.url),'utf8')
 assert.match(data, /user:\s*\{\s*name: session\.user\.name \?\? null, email: session\.user\.email \}/)
 assert.doesNotMatch(renderer,/user=\{signedIn \? user : undefined\}/)
})

test('hidden and unset display metadata remains absent even with complete copy',async()=>{
 for(const display of ['hidden',null,undefined])assert.deepEqual(await readCatalogEntries({find:async()=>({docs:[{state:'published',catalog:{...catalogMetadataSeed[0],display}}]})}),[])
})

test('configured free registration projects authored copy without pending date; other catalog courses retain behavior',async()=>{
 const env={APP_ENV:'local',WAITLIST_ENABLED:'true',EMAIL_SENDING_ENABLED:'false',EMAIL_TEST_SEND_ENABLED:'false',WAITLIST_CONVERSION_ENABLED:'false',WAITLIST_ORIGIN:'http://127.0.0.1:8994',WAITLIST_RATE_SECRET:'q'.repeat(32),WAITLIST_EXCLUDED_EMAILS:'excluded@example.invalid',OFFERING_CHECKOUT_CLOSED:'false'}
 const prior=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]))
 Object.assign(process.env,env)
 try {
 for(const slug of ['masa-banishima','another-scheduled-course']) {
  const docs=[{id:100,slug,landing:{enabled:true,published:true},schedule:{paymentRequiresDates:true},catalog:{...catalogMetadataSeed[0],description:'Configured approved description'}},{id:101,slug:'chronic-dehydration',catalog:catalogMetadataSeed[1]}]
  const entries=await readCatalogEntries({find:async()=>({docs}),db:{pool:{query:async()=>({rows:[{course_id:100,mode:'waitlist'}]})}}})
  assert.equal(entries.length,2)
  assert.equal(entries[0].body,'Configured approved description')
  assert.equal(entries[0].href,'/courses/'+slug+'/waitlist')
  assert.equal(entries[0].showPendingDate,false)
  assert.equal(entries[1].showPendingDate,true)
  assert.equal(entries[1].status,'upcoming')
  assert.equal(entries[1].href,catalogMetadataSeed[1].href)
 }
 } finally {for(const [key,value] of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value}}
})


test('separate editorial card uses only an exact canonical free-registration destination for its pending note',async()=>{
 const canonical={course_id:100,slug:'masa-banishima',mode:'waitlist',schedule_payment_requires_dates:true}
 const makeCard=href=>({id:114,slug:'site-catalog-masa',commerce:{reconciled:true},catalog:{...catalogMetadataSeed[0],href}})
 const read=async(href,policies=[canonical])=>(await readCatalogEntries({find:async()=>({docs:[makeCard(href)]}),db:{pool:{query:async()=>({rows:policies})}}}))[0]
 for(const href of ['/courses/masa-banishima','/courses/masa-banishima/waitlist']) {
  const card=await read(href)
  assert.equal(card.showPendingDate,false)
  assert.equal(card.href,href,'CMS href remains migration-owned')
 }
 for(const href of ['https://example.invalid/courses/masa-banishima','//example.invalid/courses/masa-banishima','/courses/masa-banishima?preview=1','/courses/masa-banishima#details','/courses/another-course','/courses/masa-banishima/consent'])assert.equal((await read(href)).showPendingDate,true,href)
 for(const policy of [{...canonical,mode:'closed'},{...canonical,mode:'open'},{...canonical,schedule_payment_requires_dates:false}])assert.equal((await read('/courses/masa-banishima',[policy])).showPendingDate,true)
 assert.equal((await read('/courses/masa-banishima',[])).showPendingDate,true)
 assert.equal((await read('/courses/masa-banishima',[canonical,{course_id:114,mode:'closed'}])).showPendingDate,true,'own closed policy takes precedence')
})
