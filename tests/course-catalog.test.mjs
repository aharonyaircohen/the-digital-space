import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {readCatalogEntries} from '../site/catalog.ts'
import {catalogMetadataSeed} from '../site/seed.ts'
import {catalogFields} from '../site/collections.ts'
import {hasForbiddenCopy,forbiddenWords} from '../site/validation.ts'

test('catalog query uses public publication rules with explicit opt-in and safe projection', async () => {
 let query
 const entries=await readCatalogEntries({find:async args=>{query=args;return {docs:catalogMetadataSeed.map(catalog=>({catalog}))}}})
 assert.equal(query.collection,'courses')
 assert.equal(query.overrideAccess,true)
 assert.equal(query.depth,0)
 assert.equal(query.pagination,false)
 assert.deepEqual(query.select,{catalog:true})
 assert.deepEqual(query.where,{and:[{'catalog.listed':{equals:true}},{state:{equals:'published'}}]})
 assert.equal(entries.length,2)
 assert.deepEqual(entries.map(c=>c.status),['open','upcoming'])
 assert.equal(entries[0].formatLabel,'7 ערבים חיים · אונליין')
 assert.equal(entries[0].href,'/courses/masa-banishima')
 assert.equal(entries[1].href,'/water#water-updates')
 assert.equal(entries[1].formatLabel,'קורס דיגיטלי')
 assert.equal('id' in entries[0],false)
})

test('empty or incomplete Course metadata produces no fallback static cards',async()=>{
 for(const field of ['title','description','href','image','formatLabel','statusLabel','buttonLabel','status']) {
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
 assert.equal((sql.match(/ADD COLUMN/g)||[]).length,4)
 const seed=readFileSync(new URL('../site/seed.ts',import.meta.url),'utf8')
 assert.doesNotMatch(seed,/collection:\s*['"]courses['"]/, 'Seed never writes Course rows')
})


test('public shell passes only projected navigation identity to client header',()=>{
 const renderer=readFileSync(new URL('../site/renderer.tsx',import.meta.url),'utf8')
 assert.ok(renderer.includes('user={signedIn ? {name: user.name ?? null, email: user.email} : undefined}'))
 assert.doesNotMatch(renderer,/user=\{signedIn \? user : undefined\}/)
})
