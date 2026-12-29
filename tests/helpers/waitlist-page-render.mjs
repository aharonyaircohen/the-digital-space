import {readFileSync, existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import path from 'node:path'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'

export const pagePath = 'app/(landing)/courses/[slug]/waitlist/page.tsx'
export function baselinePageSource(ref) {
  // Unit regressions use a frozen, hash-verified narrow fixture: PR checkouts
  // need neither remote refs nor git. Local visual QA explicitly supplies its ref.
  if (!ref) return readFileSync(new URL('../fixtures/waitlist-no-headline-baseline/page.tsx.txt',import.meta.url),'utf8')
  return execFileSync('git', ['show', ref + ':' + pagePath], {encoding:'utf8',timeout:30000})
}
// Evaluate the actual async page and all its presentation dependencies. Only
// external IO/configuration boundaries are replaced; publicCourse remains real.
export async function renderWaitlistPage({slug='masa-banishima',title='מסע בנשימה',headline='',cohortLabel=null,selectedLabel,cohort,source,mode='waitlist'}={}) {
  const root=path.resolve('.')
  const configuration={headline,cohort_label:cohortLabel,short_description:'Approved description',confirmation_message:'Approved confirmation',wording_version:'fixture-v1',price_stages:[],form_hint:null,submit_note:null}
  const pool={async query(query){
    if(query.includes('FROM courses c JOIN'))return {rows:[{id:114,title,slug,mode,landing_enabled:true,landing_published:true}]}
    if(query.includes('FROM course_waitlist_configurations'))return {rows:[configuration]}
    if(query.includes('FROM course_cohorts'))return {rows:selectedLabel?[{key:'selected',label:selectedLabel,mode:null}]:[]}
    throw Error('Unexpected IO: '+query)
  }}
  const payload={db:{pool},find:async()=>({docs:[]})}
  const cache=new Map()
  function load(filename,override) {
    if(cache.has(filename))return cache.get(filename).exports
    const require=createRequire(filename)
    const compiled={exports:{}};cache.set(filename,compiled)
    const js=ts.transpileModule(override??readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText
    new Function('require','module','exports',js)(id=>{
      if(id==='payload')return {getPayload:async()=>payload}
      if(id==='@payload-config')return {default:{}}
      if(id==='next/navigation')return {notFound(){throw Error('NOT_FOUND')}}
      if(id.endsWith('/site/seo-content'))return {loadPublicOffering:async()=>null}
      if(id.endsWith('.css'))return {}
      if(id.startsWith('.')){
        const candidate=path.resolve(path.dirname(filename),id)
        const file=[candidate,candidate+'.ts',candidate+'.tsx'].find(f=>existsSync(f)&&/\.tsx?$/.test(f))
        if(file)return load(file)
      }
      return require(id)
    },compiled,compiled.exports)
    return compiled.exports
  }
  const Page=load(path.join(root,pagePath),source).default
  return renderToStaticMarkup(await Page({params:Promise.resolve({slug}),searchParams:Promise.resolve({cohort})}))
}
