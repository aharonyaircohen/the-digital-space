import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'

// Exercise the actual async route/JSX; replace only server request/data seams.
export async function consentMarkup({state='open',checkoutReady=false,consent=true}={}) {
 const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64')
 const data={course:{title:'Synthetic course',landing:{consentRevision:'approved-v1'}},offering:{state,checkoutReady,priceLabel:'₪520.00'},consent:consent?{wording:'Approved fixture consent',marketingWording:'Approved fixture marketing'}:null}
 const replacements=new Map([
  ['next/headers',moduleUrl('export async function cookies(){return {get(){}}}')],
  ['next/navigation',moduleUrl('export function redirect(){throw Error("redirect")}; export function notFound(){throw Error("not found")}')],
  ['../../../../../offering/screening',moduleUrl('export async function freshScreeningPass(){return true}; export const screeningCookie=()=>"fixture"')],
  ['../../../../../site/seo-content',moduleUrl(`export async function loadPublicOffering(){return ${JSON.stringify(data)}}; export async function offeringMetadata(){return {robots:{index:false,follow:false}}}`)],
  ['../../../../../offering/request',new URL('../../offering/request.ts',import.meta.url).href],
  ['../../../../../landing/site',new URL('../../landing/site.ts',import.meta.url).href],
 ])
 let source=readFileSync(new URL('../../app/(landing)/courses/[slug]/consent/page.tsx',import.meta.url),'utf8')
 source=source.replace(/from (['"])([^'"]+)\1/g,(original,quote,specifier)=>`from '${replacements.get(specifier)??import.meta.resolve(specifier)}'`)
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText.replaceAll('"react/jsx-runtime"',JSON.stringify(import.meta.resolve('react/jsx-runtime')))
 const page=(await import(moduleUrl(js))).default
 return '<!doctype html><html lang="he" dir="rtl"><body>'+renderToStaticMarkup(await page({params:Promise.resolve({slug:'synthetic-course'})}))+'</body></html>'
}
