import './register-tsx.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {waterSeed} from '../site/seed.ts'
import {approvedSitePage} from '../site/page-copy.ts'
import {hasSectionActions, hasRichTextAside} from '../site/section-content.ts'
import {migrateWaterStoryNote, guardWaterNoteMigration} from '../deployment/migrate-water-story-note.ts'
function compile(file, dependencies={}) {
 const source=ts.transpileModule(readFileSync(new URL('../'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
 const mod={exports:{}};new Function('require','module','exports',source)(name=>dependencies[name]??createRequire(new URL('../'+file,import.meta.url))(name),mod,mod.exports);return mod.exports
}

test('seed and approved water projection clear legacy note without changing other sections or input',()=>{
 const page=structuredClone(waterSeed);const story=page.sections.find(s=>s.anchor==='water-story');story.note='Legacy obsolete note';const before=structuredClone(page)
 const projected=approvedSitePage('/water',page)
 assert.equal(waterSeed.sections.find(s=>s.anchor==='water-story').note,null)
 assert.equal(projected.sections.find(s=>s.anchor==='water-story').note,null)
 assert.deepEqual(page,before)
 assert.deepEqual(approvedSitePage('/water',projected),projected)
 assert.equal(approvedSitePage('/unrelated',page),page)
})
test('only meaningful aside content keeps rich text columns',()=>{
 const blank={type:'richText',title:'Story',primaryHref:'/a'}
 assert.equal(hasSectionActions(blank),false);assert.equal(hasRichTextAside(blank),false)
 for(const field of [{note:'Note'},{imageAlt:'Portrait'},{primaryHref:'/a',primaryLabel:'Go'},{secondaryHref:'/b',secondaryLabel:'Back'}])assert.equal(hasRichTextAside({...blank,...field}),true)
})
test('hero credit is absent before successful decoding and for missing images',()=>{
 const {HeroImage}=compile('site/hero-image.tsx')
 const loading=renderToStaticMarkup(React.createElement(HeroImage,{src:'/sea.jpg',credit:'Photographer'}))
 assert.match(loading,/data-loaded="false"/);assert.doesNotMatch(loading,/site-image-credit|Photographer/)
})
const env={APP_ENV:'local',DATABASE_URL:'postgres://fixture@127.0.0.1:55510/fixture',EMAIL_SENDING_ENABLED:'false',WATER_NOTE_APPLY_CONFIRM:'tasks-110'}
test('migration refuses apply without confirmation, disabled emails and approved environment',()=>{
 assert.doesNotThrow(()=>guardWaterNoteMigration({apply:false,env:{}}))
 for(const patch of [{WATER_NOTE_APPLY_CONFIRM:''},{EMAIL_SENDING_ENABLED:'true'},{APP_ENV:'local',DATABASE_URL:'postgres://fixture@remote/fixture'}]) assert.throws(()=>guardWaterNoteMigration({apply:true,env:{...env,...patch}}))
})
function fixture(rowCount=1,rows=[{id:'one',_parent_id:10,note:'Old note'}]) {
 const calls=[];const pool={query:async(sql,values)=>{calls.push({sql,values});return {rows}},connect:async()=>({query:async(sql,values)=>{calls.push({sql,values});return {rows:[],rowCount}},release:()=>calls.push({sql:'RELEASE'})})};return {calls,pool}
}
test('migration dry run reads narrow allowlist, apply only clears note, second run is empty',async()=>{
 const f=fixture();assert.equal((await migrateWaterStoryNote(f.pool,{apply:false})).notesChanged,1);assert.equal(f.calls.length,1)
 assert.deepEqual(f.calls[0].values,['/water','water-story','richText'])
 await migrateWaterStoryNote(f.pool,{apply:true,env});assert.equal(f.calls.filter(x=>x.sql.includes('SET note=NULL')).length,1)
 assert.equal(f.calls.at(-2).sql,'COMMIT');assert.equal(f.calls.at(-1).sql,'RELEASE')
 const empty=fixture(1,[]);assert.equal((await migrateWaterStoryNote(empty.pool,{apply:true,env})).notesChanged,0);assert.equal(empty.calls.length,1)
})
test('migration rolls back and releases client on concurrent note or identity change',async()=>{
 const f=fixture(0);await assert.rejects(migrateWaterStoryNote(f.pool,{apply:true,env}),/CONCURRENT_EDIT/)
 assert.equal(f.calls.at(-2).sql,'ROLLBACK');assert.equal(f.calls.at(-1).sql,'RELEASE');assert.equal(f.calls.some(x=>x.sql==='COMMIT'),false)
})

test('actual renderer omits absent-image credit and empty rich text actions; preserves meaningful aside',()=>{
 const {SectionRenderer}=compile('site/renderer.tsx',{
  '../content/manual-system-media':{manualDemoPhoto:{}}, './page-copy':{}, './home':{}, './systems':{}, './water-request':{}, './home-images':{}, './link-policy':{publicLinkProps:()=>({})}, './article-title':{}, './article-image':{}, './catalog-action':{}, './home-article-image':{},
  './data':{}, './motion':{}, './site.css':{}, './home-canonical.css':{}, './article-image.css':{},
 })
 const hero=renderToStaticMarkup(React.createElement(SectionRenderer,{section:{type:'hero',id:'hero',title:'Title',image:null,imageCredit:'Orphan'},path:'/test'}))
 assert.doesNotMatch(hero,/site-image-credit|Orphan|site-hero-media/)
 const plain=renderToStaticMarkup(React.createElement(SectionRenderer,{section:{type:'richText',id:'story',title:'Story'},path:'/test'}))
 assert.match(plain,/site-richText-single/);assert.doesNotMatch(plain,/site-actions/)
 const aside=renderToStaticMarkup(React.createElement(SectionRenderer,{section:{type:'richText',id:'story',title:'Story',note:'Keep note',primaryHref:'/a',primaryLabel:'Go'},path:'/test'}))
 assert.doesNotMatch(aside,/site-richText-single/);assert.match(aside,/site-pullquote/);assert.match(aside,/site-actions/)
})
