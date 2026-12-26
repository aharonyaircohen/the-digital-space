import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {metadataForContent,siteOrigin} from '../site/seo.ts'

function metadataReader(data) {
 const source=readFileSync(new URL('../site/seo-content.ts',import.meta.url),'utf8')
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
 const mod={exports:{}}
 const seams={react:{cache:fn=>fn},'../offering/runtime':{publicOffering:async()=>data},'./seo':{metadataForContent}}
 new Function('require','exports','module',js)(name=>{assert.ok(Object.hasOwn(seams,name),name);return seams[name]},mod.exports,mod)
 return mod.exports.offeringMetadata
}

test('generic offering metadata uses canonical main adapters for landing and every private stage',async()=>{
 const offeringMetadata=metadataReader({course:{title:'Synthetic course',landing:{heroTitle:'Synthetic hero',lead:'Synthetic course description',seoTitle:'Synthetic SEO title'}},shareImageUrl:'/images/social/brand-default.jpg'})
 for(const stage of [undefined,'consent','screening','screening/stop','welcome']){
  const metadata=await offeringMetadata('synthetic-course',stage)
  const url=siteOrigin()+'/courses/synthetic-course'+(stage?'/'+stage:'')
  assert.equal(metadata.alternates.canonical,url)
  assert.equal(metadata.openGraph.url,url)
  assert.equal(metadata.openGraph.description,'Synthetic course description')
  assert.equal(metadata.twitter.card,'summary_large_image')
  assert.ok(metadata.openGraph.images[0].url.startsWith(siteOrigin()))
  if(stage)assert.deepEqual(metadata.robots,{index:false,follow:false})
  else assert.deepEqual(metadata.title,{absolute:'Synthetic SEO title'})
 }
})

test('missing offering metadata stays noindex and does not expose unrelated course data',async()=>{
 const metadata=await metadataReader(null)('missing-course','consent')
 assert.equal(metadata.alternates.canonical,siteOrigin()+'/courses/missing-course/consent')
 assert.deepEqual(metadata.robots,{index:false,follow:false})
 assert.ok(!JSON.stringify(metadata).includes('Synthetic'))
})
