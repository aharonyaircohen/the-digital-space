import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'

// Exercise the actual async route/JSX; replace only server request/data seams.
export async function consentMarkup({state='open',checkoutReady=false,consent=true,conversion=false,user=null,checkboxLabel,query={},intentRow=null}={}) {
 const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64')
 const data={course:{id:7,...(conversion?{conversion:{state:'priority_open'}}:{}),title:'Synthetic course',landing:{consentRevision:'approved-v1'}},offering:{state,checkoutReady,priceLabel:'₪520.00'},consent:consent?{wording:checkboxLabel?'Approved fixture consent\nSecond approved line':'Approved fixture consent',checkboxLabel,marketingWording:'Approved fixture marketing'}:null}
 const replacements=new Map([
  ['../../../../../landing/consent-label',new URL('../../landing/consent-label.ts',import.meta.url).href],
  ['../../../../../landing/coupon-errors',new URL('../../landing/coupon-errors.ts',import.meta.url).href],
  ['../../../../../site/link-policy',new URL('../../site/link-policy.ts',import.meta.url).href],
  ['../../../../../offering/grow-make-config',new URL('../../offering/grow-make-config.ts',import.meta.url).href],
  ['../../../../../simulation/config',new URL('../../simulation/config.ts',import.meta.url).href],
  ['../../../../../simulation/policy',new URL('../../simulation/policy.ts',import.meta.url).href],
  ['../../../../../conversion/store',conversion?moduleUrl('export async function transaction(_pool,work){return work({})}'):new URL('../../conversion/store.ts',import.meta.url).href],
  ['../../../../../conversion/public-checkout',conversion?moduleUrl('export async function publicConversionAccess(_db,_course,user){if(user?.role!=="learner"||user?._strategy!=="google-learner-session")throw Error("unavailable")}'):new URL('../../conversion/public-checkout.ts',import.meta.url).href],
  ['next/headers',moduleUrl('export async function cookies(){return {get(){}}};export async function headers(){return new Headers()}')],
  ['next/navigation',moduleUrl('export function redirect(target){throw Error("redirect:"+target)}; export function notFound(){throw Error("not found")}')],
  ['../../../../../offering/screening',moduleUrl('export async function freshScreeningPass(){return true}; export const screeningCookie=()=>"fixture"')],
  ['../../../../../site/seo-content',moduleUrl(`export async function loadPublicOffering(){const data=${JSON.stringify(data)};data.payload={auth:async()=>({user:${JSON.stringify(user)}}),db:{pool:{query:async()=>({rows:${JSON.stringify(intentRow?[intentRow]:[])}})}}};return data}; export async function offeringMetadata(){return {robots:{index:false,follow:false}}}`)],
  ['../../../../../offering/request',new URL('../../offering/request.ts',import.meta.url).href],
  ['../../../../../landing/site',new URL('../../landing/site.ts',import.meta.url).href],
 ])
 let source=readFileSync(new URL('../../app/(landing)/courses/[slug]/consent/page.tsx',import.meta.url),'utf8')
 source=source.replace(/from (['"])([^'"]+)\1/g,(original,quote,specifier)=>`from '${replacements.get(specifier)??import.meta.resolve(specifier)}'`)
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText.replaceAll('"react/jsx-runtime"',JSON.stringify(import.meta.resolve('react/jsx-runtime')))
 const page=(await import(moduleUrl(js))).default
 return '<!doctype html><html lang="he" dir="rtl"><body>'+renderToStaticMarkup(await page({params:Promise.resolve({slug:'synthetic-course'}),searchParams:Promise.resolve(query)}))+'</body></html>'
}
