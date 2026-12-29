import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import * as jsxRuntime from 'react/jsx-runtime'
import {renderToStaticMarkup} from 'react-dom/server'
import {waitlistFormProfile} from '../waitlist/course-profile.ts'
import {metadataForContent,siteOrigin} from '../site/seo.ts'

function reader({active=true,course={title:'Existing course title',config:{short_description:'Existing approved course description'}},offering=null}={}) {
 const source=readFileSync(new URL('../app/(landing)/courses/[slug]/waitlist/page.tsx',import.meta.url),'utf8')
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
 const calls=[]
 const seams={
  '../../../../../waitlist/masa-copy':{masaSlug:'masa-banishima'},
  '../../../../../waitlist/price-stages':{PriceStages:()=>null},
  '../../../../../site/emphasis':{},
  '../../../../../site/link-policy':{publicLinkProps:()=>({})},
  '../../../../../waitlist/course-profile':{waitlistFormProfile},
  '../../../../../site/chronic-dehydration-draft-copy':{},
  '../../../../../courses/chronic-dehydration-policy':{},
  '../../../../../site/seo-content':{loadPublicOffering:async()=>offering},
  '../../../../../site/seo':{metadataForContent},
  'next/navigation':{notFound:()=>{throw new Error('not found')}},
  payload:{getPayload:async()=>({db:{pool:{}},find:async()=>{throw Error('Masa must not query water lessons')}})},
  '@payload-config':{},
  '../../../../../waitlist/postgres':{publicCourse:async(_pool,slug,cohort)=>{calls.push({slug,cohort});return course}},
  '../../../../../waitlist/policy':{activationReady:()=>active},
  '../../../../../waitlist/normalize':{},'../../../../../waitlist/copy':{},
  './waitlist-form':{WaitlistForm:()=>null},'./waitlist.css':{},'react/jsx-runtime':jsxRuntime,
 }
 const mod={exports:{}}
 new Function('require','exports','module',js)(name=>{assert.ok(Object.hasOwn(seams,name),name);return seams[name]},mod.exports,mod)
 return {generate:mod.exports.generateMetadata,page:mod.exports.default,calls}
}
const props={params:Promise.resolve({slug:'existing-course'}),searchParams:Promise.resolve({cohort:'existing-cohort',utm_source:'private-tracking',sent:'1'})}
for(const [label,offering,image] of [
 ['social image',{shareImageUrl:'/courses/masa-banishima/social-card.jpg',heroUrl:'/images/hero.jpg'},'/courses/masa-banishima/social-card.jpg'],
 ['hero image',{heroUrl:'/images/hero.jpg'},'/images/hero.jpg'],
 ['default image',{},'/images/social/brand-default.jpg'],
 ['missing offering',null,'/images/social/brand-default.jpg'],
])test(`waitlist metadata preserves approved course content and ${label}`,async()=>{
 const {generate,calls}=reader({offering})
 const m=await generate(props)
 const url=siteOrigin()+'/courses/existing-course/waitlist'
 assert.deepEqual(m.title,{absolute:'Existing course title'})
 assert.equal(m.description,'Existing approved course description')
 assert.equal(m.openGraph.title,m.title.absolute)
 assert.equal(m.openGraph.description,m.description)
 assert.equal(m.openGraph.url,url)
 assert.equal(m.alternates.canonical,url)
 assert.equal(m.openGraph.type,'website')
 assert.equal(m.openGraph.locale,'he_IL')
 assert.equal(m.openGraph.images[0].url,siteOrigin()+image)
 assert.equal(m.twitter.card,'summary_large_image')
 assert.equal(m.twitter.title,m.openGraph.title)
 assert.equal(m.twitter.description,m.description)
 assert.equal(m.twitter.images[0].url,m.openGraph.images[0].url)
 assert.deepEqual(m.robots,{index:false,follow:false})
 assert.deepEqual(calls,[{slug:'existing-course',cohort:'existing-cohort'}])
 assert.doesNotMatch(JSON.stringify(m),/private-tracking|existing-cohort|sent=/)
})
test('disabled waitlists and unavailable courses do not expose metadata',async()=>{
 for(const options of [{active:false},{course:null}])await assert.rejects(reader(options).generate(props),/not found/)
})


test('Masa form profile keeps the course back link and never performs water-only lesson lookup',async()=>{
 const {page}=reader({course:{title:'מסע בנשימה',mode:'waitlist',config:{headline:'מסע בנשימה',short_description:'Approved existing copy',confirmation_message:'Approved existing confirmation'}}})
 const html=renderToStaticMarkup(await page({params:Promise.resolve({slug:'masa-banishima'}),searchParams:Promise.resolve({})}))
 assert.ok(html.includes('class="waitlist-back" href="/courses/masa-banishima"'))
 assert.doesNotMatch(html,/href="\/learn\//)
})
