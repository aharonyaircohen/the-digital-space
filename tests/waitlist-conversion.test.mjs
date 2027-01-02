import test from 'node:test'
import ts from 'typescript'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {hour,priorityDuration,batchTiming,priorityActive,assertUnlimited,transportEnabled,manualAcknowledgment} from '../conversion/policy.ts'
import {approvedTemplates,renderConversion,sourceDigest,registrationLink} from '../conversion/templates.ts'
import {conversionCollections} from '../conversion/model.ts'
import {conversionEndpoints,requireMutation} from '../conversion/endpoints.ts'
import {csrfToken} from '../offering/request.ts'
import {optOutUrl,verifyOptOut} from '../conversion/opt-out.ts'
import {resolveCourseOffering} from '../offering/domain.ts'
import {dispatchBatch} from '../conversion/dispatch.ts'
const start=new Date('2026-12-22T00:00:00Z'),expires=new Date(+start+priorityDuration)
const o={state:'priority_open',capacity:null,starts_at:start,expires_at:expires}
test('priority is exactly 48 elapsed hours and starts only after launch',()=>{
 assert.equal(priorityDuration,48*hour)
 assert.equal(priorityActive({...o,state:'ready',starts_at:null,expires_at:null},start),false)
 for(const n of [0,1,47.999])assert.equal(priorityActive(o,new Date(+start+n*hour)),true)
 assert.equal(priorityActive(o,expires),false)
 assert.equal(priorityActive(o,new Date(+start-1)),false)
})
test('single reminder inclusive 6–18 hour boundaries, rejects early/late/expired',()=>{
 for(const h of [6,18,12])assert.equal(batchTiming('reminder',o,new Date(+expires-h*hour)),true)
 for(const h of [6-1/hour,18+1/hour,0,-1])assert.equal(batchTiming('reminder',o,new Date(+expires-h*hour)),false)
 assert.equal(batchTiming('reminder',{...o,state:'closed'},new Date(+expires-12*hour)),false)
})
test('no reduced opening clock shortcut; launch owns original expiry',()=>{
 assert.equal(batchTiming('opening',o,start),true)
 assert.equal(batchTiming('opening',o,expires),false)
 const source=readFileSync(new URL('../conversion/store.ts',import.meta.url),'utf8')
 assert.match(source,/starts_at=\$2,expires_at=\$3/)
 assert.match(source,/opening_already_launched/)
 assert.doesNotMatch(source,/42\s*\*/)
})
test('versioned draft source, subjects, bodies, greeting and placeholders remain verbatim',()=>{
 const source=readFileSync(new URL('../conversion/templates/draft-2027-01-02.md',import.meta.url),'utf8')
 assert.equal(createHash('sha256').update(source).digest('hex'),sourceDigest)
 const parsed=[...source.matchAll(/## \d\. (.*?)\nSubject:\n`(.*?)`\n\nBody:\n```\n(.*?)\n```/gs)]
 const fallback=source.match(/Fallback when `firstName` is empty: `([^`]+)`/)[1]
 for(const [index,kind] of ['opening','reminder'].entries()){
  assert.deepEqual(approvedTemplates[index],{key:parsed[index][1],subject:parsed[index][2],body:parsed[index][3]})
  for(const firstName of ['Synthetic','']){
   const output=renderConversion(kind,{courseTitle:'Synthetic course',firstName,deadline:'24/12/2026 02:00',link:'https://example.invalid/courses/synthetic/consent'})
   assert.equal(output.text.split('\n')[0],firstName?parsed[index][3].split('\n')[0].replace('{{firstName}}',firstName):fallback)
   assert.doesNotMatch(output.text,/\{\{|\[.*\]|quota|capacity|seats/i)
   let expected=parsed[index][3];if(!firstName)expected=expected.replace(expected.split('\n')[0],fallback)
   expected=expected.replaceAll('{{firstName}}',firstName).replaceAll('[שם הקורס]','Synthetic course').replaceAll('[תאריך/שעה]','24/12/2026 02:00').replaceAll('[קישור להרשמה]','https://example.invalid/courses/synthetic/consent')
   assert.equal(output.text,expected)
  }
 }
})
test('registration link contains no token or email; unsafe placeholders and URLs fail',()=>{
 const link=registrationLink('https://example.invalid','synthetic')
 assert.equal(link,'https://example.invalid/courses/synthetic/consent')
 for(const bad of ['https://example.invalid/?email=x','javascript:alert(1)','https://user:pass@example.invalid/'])assert.throws(()=>renderConversion('opening',{courseTitle:'Title',firstName:'',deadline:'Date',link:bad}))
 assert.throws(()=>renderConversion('opening',{courseTitle:'{{unknown}}',firstName:'',deadline:'Date',link}))
})
test('capped rollout is blocked and transport requires all independent safety gates',async()=>{
 assert.doesNotThrow(()=>assertUnlimited({capacity:null}));assert.throws(()=>assertUnlimited({capacity:3}))
 const env={WAITLIST_CONVERSION_ENABLED:'true',WAITLIST_CONVERSION_TRANSPORT_ENABLED:'true',EMAIL_SENDING_ENABLED:'true',BREVO_SYNC_ENABLED:'false'}
 assert.equal(transportEnabled(env),true)
 for(const key of Object.keys(env))assert.equal(transportEnabled({...env,[key]:undefined}),false)
 const old=process.env.EMAIL_SENDING_ENABLED;process.env.EMAIL_SENDING_ENABLED='false'
 try {assert.deepEqual(await dispatchBatch({query(){throw Error('must not query')}},1,1,1),{disabled:true,sent:0})}finally{if(old===undefined)delete process.env.EMAIL_SENDING_ENABLED;else process.env.EMAIL_SENDING_ENABLED=old}
})
test('every native mutation including local API overrides rejects even enabled admin',()=>{
 for(const collection of conversionCollections){
  for(const op of ['create','update','delete','updateByID','deleteByID']){
   assert.equal(collection.access.create(),false);assert.equal(collection.access.update(),false);assert.equal(collection.access.delete(),false)
   assert.throws(()=>collection.hooks.beforeOperation[0]({operation:op,args:{overrideAccess:true},req:{user:{role:'admin',disabled:false}}}))
  }
  assert.throws(()=>collection.hooks.beforeChange[0]({overrideAccess:true}));assert.throws(()=>collection.hooks.beforeDelete[0]({overrideAccess:true}))
 }
})
test('all admin endpoints deny anonymous, learner and disabled admin before database',async()=>{
 for(const endpoint of conversionEndpoints.filter(e=>!e.path.endsWith('/checkout')&&!e.path.endsWith('/access')))for(const user of [null,{role:'learner'},{role:'admin',disabled:true}]){
  const r=await endpoint.handler({user,payload:{db:{pool:{query(){throw Error('must not query')}}}}});assert.equal(r.status,403)
 }
})
test('admin mutation requires same-origin metadata and a valid course-scoped CSRF',()=>{
 const prior={origin:process.env.WAITLIST_ORIGIN,secret:process.env.PAYLOAD_SECRET};process.env.WAITLIST_ORIGIN='http://127.0.0.1:8899';process.env.PAYLOAD_SECRET='local-synthetic-32-character-secret'
 try {
  const req={headers:new Headers({origin:process.env.WAITLIST_ORIGIN,'sec-fetch-site':'same-origin'})},token=csrfToken('conversion:1',process.env.PAYLOAD_SECRET)
  requireMutation(req,1,token)
  assert.throws(()=>requireMutation(req,2,token));assert.throws(()=>requireMutation(req,1,''));assert.throws(()=>requireMutation({headers:new Headers()},1,token))
 }finally{for(const [key,value]of [['WAITLIST_ORIGIN',prior.origin],['PAYLOAD_SECRET',prior.secret]])if(value===undefined)delete process.env[key];else process.env[key]=value}
 assert.ok(manualAcknowledgment.includes('manual'))
})
test('signed waitlist opt-out is purpose and course scoped, without email',()=>{
 const secret='local-synthetic-32-character-secret',url=new URL(optOutUrl('https://example.invalid',secret,1,2))
 assert.deepEqual(verifyOptOut(url.searchParams,secret),{entryId:1,courseId:2})
 url.searchParams.set('course','3');assert.equal(verifyOptOut(url.searchParams,secret),null)
 assert.equal(verifyOptOut(new URLSearchParams(),secret),null)
})
test('manual conversion authority overrides legacy schedules; threshold never opens',()=>{
 const prior=process.env.WAITLIST_CONVERSION_ENABLED;process.env.WAITLIST_CONVERSION_ENABLED='true'
 const course={id:1,slug:'synthetic',commerce:{priceMinor:100,currency:'ILS',growPageUrl:'https://pay.grow.link/test',growPageId:'page',registrationMode:'open',reconciled:true},landing:{enabled:true,published:true,consentRevision:'approved'},conversion:{state:'ready',capacity:null,startsAt:null,expiresAt:null}}
 try {
  for(const state of ['draft','ready','closed','archived'])assert.equal(resolveCourseOffering({...course,conversion:{...course.conversion,state}},start).state,'closed')
  assert.equal(resolveCourseOffering({...course,conversion:{...course.conversion,state:'priority_open',startsAt:start.toISOString(),expiresAt:expires.toISOString()}},expires).state,'closed')
  assert.equal(resolveCourseOffering({...course,conversion:{...course.conversion,state:'public_open'}},expires).state,'open')
  process.env.WAITLIST_CONVERSION_ENABLED='false';assert.equal(resolveCourseOffering({...course,conversion:{...course.conversion,state:'public_open'}},expires).state,'closed')
 }finally{if(prior===undefined)delete process.env.WAITLIST_CONVERSION_ENABLED;else process.env.WAITLIST_CONVERSION_ENABLED=prior}
 void randomUUID
})
test('learner access does not accept a password-only, disabled or admin identity',async()=>{
 const {verifiedLearner}=await import('../conversion/checkout.ts')
 for(const user of [null,{id:1,role:'admin',_strategy:'google-learner-session'},{id:2,role:'learner',disabled:true,_strategy:'google-learner-session'},{id:2,role:'learner',_strategy:'local-jwt'}])await assert.rejects(()=>verifiedLearner({query(){throw Error('must not query')}},user))
})
test('disabling conversion cannot fall back to grandfathered provider receipt acceptance',async()=>{
 const {verifyOfferingReceipt}=await import('../offering/verification.ts')
 const prior=process.env.WAITLIST_CONVERSION_ENABLED;process.env.WAITLIST_CONVERSION_ENABLED='false'
 try {
  const result=await verifyOfferingReceipt({async query(sql){assert.match(sql,/SELECT id FROM registration_offerings/);return {rows:[{id:1}]}}},1,{},new Date().toISOString())
  assert.equal(result.reason,'missing_reference');assert.equal(result.version,'conversion-v1')
 }finally{if(prior===undefined)delete process.env.WAITLIST_CONVERSION_ENABLED;else process.env.WAITLIST_CONVERSION_ENABLED=prior}
})

test('legacy consent blocks actual conversion offerings even while disabled, never policy-only courses',()=>{
 const source=readFileSync(new URL('../landing/consent.ts',import.meta.url),'utf8')
 assert.match(source,/SELECT id FROM registration_offerings WHERE course_id=/)
 assert.doesNotMatch(source,/SELECT id FROM course_registration_policies/)
 assert.doesNotMatch(source,/WAITLIST_CONVERSION_ENABLED/)
})

// Exercise the actual route with real link verification and origin validation.
// Only configuration and persistence are replaced; no database or network is used.
async function optOutRoute({enabled = true} = {}) {
 const moduleUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64')
 const replacements=new Map([
  ['@payload-config',moduleUrl('export default {}')],
  ['../../../emails/config',moduleUrl(`export function linkSecret(){return ${enabled ? '"local-opt-out-regression-fixture-secret"' : 'undefined'}}`)],
  ['../../../conversion/opt-out',moduleUrl(`export {verifyOptOut} from ${JSON.stringify(new URL('../conversion/opt-out.ts',import.meta.url).href)};export async function applyOptOut(){}`)],
  ['../../../offering/request',new URL('../offering/request.ts',import.meta.url).href],
  ['../../emails/unsubscribe/view',new URL('../app/emails/unsubscribe/view.ts',import.meta.url).href],
 ])
 let source=readFileSync(new URL('../app/waitlist/opt-out/route.ts',import.meta.url),'utf8')
 // The success seam records persistence calls in an isolated module instance.
 const payloadUrl=moduleUrl(`export const state={calls:0};export async function getPayload(){state.calls++;return {db:{pool:{}}}}`)
 replacements.set('payload',payloadUrl)
 source=source.replace(/from (['"])([^'"]+)\1/g,(_original,_quote,specifier)=>`from '${replacements.get(specifier)??import.meta.resolve(specifier)}'`)
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
 const route=await import(moduleUrl(js))
 const persistence=(await import(payloadUrl)).state
 return {route,persistence,initialCalls:persistence.calls,url:optOutUrl('https://example.invalid','local-opt-out-regression-fixture-secret',1,2)}
}
for(const [name,headers] of [
 ['cross-origin',{origin:'https://other.invalid','sec-fetch-site':'cross-site'}],
 ['missing-origin',{'sec-fetch-site':'same-origin'}],
 ['cross-site metadata',{origin:'https://example.invalid','sec-fetch-site':'cross-site'}],
])test(`waitlist opt-out POST rejects ${name} before persistence`,async()=>{
 const {route,persistence,initialCalls,url}=await optOutRoute()
 const response=await route.POST(new Request(url,{method:'POST',headers}))
 assert.equal(response.status,403)
 assert.equal(persistence.calls,initialCalls)
})
test('waitlist opt-out signed GET confirms and same-origin form POST succeeds',async()=>{
 const {route,persistence,initialCalls,url}=await optOutRoute()
 const confirmation=await route.GET(new Request(url))
 assert.equal(confirmation.status,200)
 const html=await confirmation.text()
 assert.match(html,/<form[^>]*method="post"/i)
 assert.equal(persistence.calls,initialCalls)
 const response=await route.POST(new Request(url,{method:'POST',headers:{origin:new URL(url).origin,'sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'}}))
 assert.equal(response.status,200)
 assert.equal(persistence.calls,initialCalls+1)
})


test('unsigned waitlist opt-out GET and same-origin POST reject before persistence', async () => {
 const {route,persistence,initialCalls,url}=await optOutRoute()
 const unsigned=new URL(url);unsigned.search=''
 const {assertTokenizedResponse}=await import('./public-social-metadata.integration.mjs')
 await assertTokenizedResponse(await route.GET(new Request(unsigned)),unsigned.pathname)
 const response=await route.POST(new Request(unsigned,{method:'POST',headers:{origin:unsigned.origin,'sec-fetch-site':'same-origin'}}))
 assert.equal(response.status,400)
 assert.equal(persistence.calls,initialCalls)
})


test('waitlist opt-out keeps tokenized-action security headers on every response path', async () => {
 for (const enabled of [true, false]) {
  const {route,url}=await optOutRoute({enabled})
  const unsigned=new URL(url);unsigned.search=''
  for (const [method,target,headers,status] of [
   ['GET',url,{},enabled?200:404],
   ['GET',unsigned,{},enabled?400:404],
   ['POST',url,{origin:new URL(url).origin,'sec-fetch-site':'same-origin'},enabled?200:404],
   ['POST',unsigned,{origin:new URL(url).origin,'sec-fetch-site':'same-origin'},enabled?400:404],
   ['POST',url,{origin:'https://other.invalid','sec-fetch-site':'cross-site'},403],
  ]) {
   const response=await route[method](new Request(target,{method,headers}))
   assert.equal(response.status,status)
   assert.equal(response.headers.get('referrer-policy'),'no-referrer')
   assert.equal(response.headers.get('cache-control'),'no-store')
   assert.equal(response.headers.get('x-robots-tag'),'noindex')
  }
 }
})
