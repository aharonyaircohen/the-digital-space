import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseGrowMakeBody,strictGrowMakeJson} from '../offering/grow-make-body.ts'
import {normalizeGrowMakeCallback,evaluateGrowMakeDecision,growMakeHash,growMakeCreationRequest,parseGrowMakeCreationResponse} from '../offering/provider.ts'
import {growMakeFeatureEnabled,readGrowMakeConfig,readGrowMakeApprovalTransport} from '../offering/grow-make-config.ts'
const fixture=JSON.parse(readFileSync(new URL('../docs/specs/fixtures/sandbox-callback-proof130a.json',import.meta.url)))
const reference='a'.repeat(32)
const receipt=()=>({...fixture.body,data:{...fixture.body.data,customFields:{cField1:reference}}})
const intent={id:'00000000-0000-4000-8000-000000000000',provider:'grow_make',reference,environment:'sandbox',price_minor:36000,currency:'ILS',status:'created',payment_id:null,expires_at:'2100-01-01',consent_snapshot:{approved:true}}
const binding={reference,environment:'sandbox',payment_link_process_id:'91604',payment_link_process_token_hash:growMakeHash('0'.repeat(32))}
test('captured exact sanitized fixture normalizes, but proof130a is not a production reference',()=>{
 assert.equal(normalizeGrowMakeCallback(fixture.body).ok,false)
 const normalized=normalizeGrowMakeCallback(receipt());assert.equal(normalized.ok,true)
 assert.equal(normalized.value.amountMinor,36000)
 assert.equal(evaluateGrowMakeDecision({intent,binding,callback:normalized.value,previous:null}).kind,'accept')
})
test('callback-only process values are irrelevant to link binding and redelivery',()=>{
 const raw=receipt()
 const first=normalizeGrowMakeCallback(raw).value
 for(const extra of [{processId:undefined,processToken:undefined},{processId:'different-callback-id',processToken:'different-callback-token'}]){
  const normalized=normalizeGrowMakeCallback({...raw,data:{...raw.data,...extra}})
  assert.equal(normalized.ok,true)
  const decision=evaluateGrowMakeDecision({intent,binding,callback:normalized.value,previous:null})
  assert.equal(decision.kind,'accept')
  assert.equal(evaluateGrowMakeDecision({intent,binding,callback:normalized.value,previous:{decision_digest:evaluateGrowMakeDecision({intent,binding,callback:first,previous:null}).digest,approval_outcome:'failed',approval_eligible:true}}).kind,'duplicate')
 }
})
test('strict bounded JSON and forms reject duplicate/escaped keys, malformed bodies and unsupported encodings',async()=>{
 for(const body of ['{"status":1,"status":2}','{"a":{"x":1,"\\u0078":2}}','{"__proto__":{}}','[1,]','{"x":01}'])assert.throws(()=>strictGrowMakeJson(body))
 for(const [text,type] of [['data[sum]=360&data[sum]=360','application/x-www-form-urlencoded'],['data=%GG','application/x-www-form-urlencoded'],['{}','multipart/form-data'],['x'.repeat(65537),'application/json']])assert.equal(await parseGrowMakeBody(Buffer.from(text),type),null)
 assert.deepEqual(strictGrowMakeJson('{"a":[1,true,null,"x"]}'),{a:[1,true,null,'x']})
})
test('identity binding, exact decimals, paid status and immutable duplicate evidence',()=>{
 const callback=normalizeGrowMakeCallback(receipt()).value
 const decide=(patch={},prior=null)=>evaluateGrowMakeDecision({intent,binding,callback:{...callback,...patch},previous:prior})
 const first=decide();assert.equal(first.kind,'accept')
 for(const patch of [{amountMinor:36001},{environment:'production'},{firstPaymentMinor:1},{statusCode:'1'},{transactionTypeId:'2'},{paymentType:'1'},{paymentsNum:'1'},{allPaymentsNum:'2'},{paymentLinkProcessId:'wrong'},{reference:'b'.repeat(32)},{paymentLinkProcessToken:'wrong'}])assert.notEqual(decide(patch).kind,'accept')
 assert.equal(decide({}, {decision_digest:first.digest,approval_outcome:'failed',approval_eligible:true}).kind,'duplicate')
 assert.equal(decide({amountMinor:35999},{decision_digest:first.digest,approval_outcome:'failed',approval_eligible:true}).kind,'conflict')
 assert.equal(decide({}, {decision_digest:first.digest,approval_outcome:'failed',approval_eligible:false}).approvalEligible,false)
 for(const sum of ['360.001','3.6e2','360,00','-360',' 360'])assert.equal(normalizeGrowMakeCallback({...receipt(),data:{...receipt().data,sum}}).value.amountMinor,null)
})
test('B single secret path, strict echoes, environment host separation and payment-link pair without callback-only process fields',()=>{
 const made=growMakeCreationRequest({intentId:intent.id,reference,environment:'sandbox',firstName:'Test',lastName:'Proof',email:'proof@example.invalid',phone:'0500000000',requireMobile:true,notifyUrl:'https://app.example.invalid/api/webhooks/grow-make/'+'b'.repeat(64)})
 assert.equal(made.ok,true)
 const result={status:1,err:'',...made.value,paymentUrl:'https://sandbox.grow.link/test',paymentLinkProcessId:'91604',paymentLinkProcessToken:'0'.repeat(32)}
 assert.equal(parseGrowMakeCreationResponse(result,made.value).ok,true)
 for(const patch of [{paymentUrl:'https://pay.grow.link/test'},{paymentUrl:'http://sandbox.grow.link/test'},{intentId:'wrong'},{paymentLinkProcessToken:null},{paymentLinkProcessId:null}])assert.equal(parseGrowMakeCreationResponse({...result,...patch},made.value).ok,false)
})
test('off by default including mobile, invalid flag fails closed, rollback A transport independent',()=>{
 assert.equal(growMakeFeatureEnabled({}),false);assert.equal(readGrowMakeConfig({GROW_MAKE_REQUIRE_MOBILE:'true'}),undefined)
 assert.throws(()=>growMakeFeatureEnabled({GROW_MAKE_PAYMENTS_ENABLED:'yes'}))
 assert.ok(readGrowMakeApprovalTransport({GROW_MAKE_ENVIRONMENT:'sandbox',GROW_MAKE_PAYMENTS_ENABLED:'false',GROW_MAKE_A_URL:'https://hook.eu1.make.com/synthetic',GROW_MAKE_HEADER_SECRET:'x'.repeat(32)},'sandbox'))
})

test('generic intake and retry machinery cannot claim reserved Grow/Make provenance',async()=>{
 const {enrollmentInput,processInbox}=await import('../integrations/intake.ts')
 assert.throws(()=>enrollmentInput({provider:'grow_make',externalEventId:'forged',email:'qa@example.invalid',name:'QA',courseId:8}),/invalid_payload/)
 let calls=0
 const db={query:async sql=>{calls++;return {rows:sql.startsWith('SELECT id,provider')?[{id:1,provider:'grow_make',payload:{}}]:[]}},release(){}}
 assert.equal(await processInbox({connect:async()=>db},1),'unchanged');assert.equal(calls,3)
})

test('legacy Masa submit delegates to personal-link consent on opt-in even when unreconciled, with no legacy write',async()=>{
 const ts=(await import('typescript')).default
 const source=readFileSync(new URL('../app/(landing)/courses/masa-banishima/consent/submit/route.ts',import.meta.url),'utf8')
 const stub=`
 import {growMakeFeatureEnabled} from ${JSON.stringify(new URL('../offering/grow-make-config.ts',import.meta.url).href)};
 export const calls={legacy:0,generic:0,writes:0};
 const forbidden=()=>{calls.writes++;throw Error('legacy payment write forbidden')};
 const genericConsentPost=async()=>{calls.generic++;return new Response(null,{status:303,headers:{Location:'/synthetic-personal-consent'}})};
 const legacyOffering=async()=>{calls.legacy++;return null};
 const legacyCheckoutIsActive=forbidden,getPayload=forbidden,config={},parseConsentForm=forbidden,
 recordConsentAndPaymentUrl=forbidden,COUPON_ERRORS={},redeemFullDiscountCoupon=forbidden,
 consentPath='/courses/masa-banishima/consent',isRegistrationOpen=()=>false,isScreeningEnabled=()=>false,screeningPath='/synthetic-screening';
 `
 const code=ts.transpileModule(stub+source.replace(/^import .*$/gm,''),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
 const route=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
 const previous=process.env.GROW_MAKE_PAYMENTS_ENABLED
 try{
  process.env.GROW_MAKE_PAYMENTS_ENABLED='true'
  assert.equal((await route.POST(new Request('http://127.0.0.1/consent',{method:'POST'}))).headers.get('location'),'/synthetic-personal-consent')
  assert.deepEqual(route.calls,{legacy:0,generic:1,writes:0})
  process.env.GROW_MAKE_PAYMENTS_ENABLED='false'
  assert.equal((await route.POST(new Request('http://127.0.0.1/consent',{method:'POST'}))).headers.get('location'),'/courses/masa-banishima/consent')
  assert.deepEqual(route.calls,{legacy:1,generic:1,writes:0})
 }finally{if(previous===undefined)delete process.env.GROW_MAKE_PAYMENTS_ENABLED;else process.env.GROW_MAKE_PAYMENTS_ENABLED=previous}
})

test('creation configuration uses only the default-off operator switch',()=>{
 const env={GROW_MAKE_PAYMENTS_ENABLED:'true',GROW_MAKE_ENVIRONMENT:'sandbox',GROW_MAKE_PAYMENT_HOST:'sandbox.grow.link',GROW_MAKE_B_URL:'https://hook.eu1.make.com/synthetic-b',GROW_MAKE_A_URL:'https://hook.eu1.make.com/synthetic-a',GROW_MAKE_HEADER_SECRET:'x'.repeat(32),GROW_MAKE_NOTIFY_ORIGIN:'https://app.example.invalid'}
 assert.equal(readGrowMakeConfig(env).creationEnabled,false)
 assert.equal(readGrowMakeConfig({...env,GROW_MAKE_CREATION_ENABLED:'true'}).creationEnabled,true)
 assert.equal(readGrowMakeConfig({...env,GROW_MAKE_CREATION_ENABLED:'false'}).creationEnabled,false)
 assert.throws(()=>readGrowMakeConfig({...env,GROW_MAKE_CREATION_ENABLED:'yes'}))
})

test('concrete Masa consent forwards price-confirmation and neutral-error query to the shared route',async()=>{
 const ts=(await import('typescript')).default
 const source=readFileSync(new URL('../app/(landing)/courses/masa-banishima/consent/page.tsx',import.meta.url),'utf8')
 const stub=`
 const paymentSimulationEnabled=()=>false,growMakeFeatureEnabled=()=>true;
 const GenericConsent=async input=>({slug:(await input.params).slug,query:await input.searchParams});
 const metadataForContent=()=>({}),landingTitle='Synthetic';
 `
 const code=ts.transpileModule(stub+source.replace(/^import .*$/gm,''),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText.replaceAll('"react/jsx-runtime"',JSON.stringify(import.meta.resolve('react/jsx-runtime')))
 const page=(await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).default
 for(const query of [{intent:'00000000-0000-4000-8000-000000000000'},{coupon:'unavailable'}])assert.deepEqual(await page({searchParams:Promise.resolve(query)}),{slug:'masa-banishima',query})
})
