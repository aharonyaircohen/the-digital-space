import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import React,{act} from 'react'
import {Window} from 'happy-dom'
import './register-tsx.cjs'

test('real Admin empty/null load, explicit save and reload never resurrect default heading',async()=>{
 const window=new Window({url:'http://127.0.0.1/admin/collections/courses/114'})
 const originals=new Map()
 let stored={headline:'',short_description:'Approved',confirmation_message:'Approved',cohort_label:null,wording_version:'v1',estimated_price_label:null,revision:1}
 const saves=[]
 const fetch=async(url,options)=>{
  if(options?.method==='POST'){
   const body=JSON.parse(options.body);saves.push(body)
   stored={...stored,headline:body.headline,revision:stored.revision+1}
   return {ok:true,json:async()=>({revision:stored.revision})}
  }
  return {ok:true,json:async()=>url.includes('/settings')?{policy:{mode:'waitlist',revision:1},configuration:stored,cohorts:[]}:url.includes('/entries?')?{rows:[],next:null}:{}}
 }
 for(const [key,value] of Object.entries({window,document:window.document,navigator:window.navigator,HTMLElement:window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true,fetch})){
  originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true})
 }
 const filename=new URL('../app/(payload)/admin/_components/course-waitlist.tsx',import.meta.url)
 const require=createRequire(filename)
 const source=readFileSync(filename,'utf8')
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
 const compiled={exports:{}}
 new Function('require','module','exports',js)(id=>{
  if(id==='@payloadcms/ui')return {useAuth:()=>({user:{role:'admin'}}),useDocumentInfo:()=>({id:114}),Pill:({children})=>children}
  if(id==='./waitlist-conversion')return {WaitlistConversionLink:()=>null}
  if(id.endsWith('.css'))return {}
  if(id==='./waitlist-price-stages')return require('./waitlist-price-stages.tsx')
  if(id==='../../../../waitlist/copy')return require('../../../../waitlist/copy.ts')
  return require(id)
 },compiled,compiled.exports)
 const root=require('react-dom/client').createRoot(window.document.body)
 try {
  for(const initial of ['',null]){
   stored={...stored,headline:initial}
   await act(async()=>root.render(React.createElement(compiled.exports.CourseWaitlistField,{key:String(initial)})))
   const input=[...window.document.querySelectorAll('label')].find(label=>label.textContent.startsWith('Headline')).querySelector('input')
   assert.equal(input.value,'')
   assert.ok(window.document.body.textContent.includes('Leave empty to hide the heading.'))
   const save=[...window.document.querySelectorAll('button')].find(button=>button.textContent==='Save settings')
   await act(async()=>save.click())
   assert.equal(saves.at(-1).headline,'')
   assert.equal(input.value,'')
   assert.equal(stored.headline,'')
  }
 } finally {
  await act(async()=>root.unmount());await window.happyDOM.abort()
  for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key)}
 }
})
