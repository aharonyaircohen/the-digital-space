import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {actionAllowed, serializeResponse} from '../docs/make/definition-evaluator.mjs'
import {GrowMakeIngressLimiter} from '../offering/grow-make-ingress.ts'
const definitions = ['a-approve-transaction','b-create-payment-link'].map(name => JSON.parse(readFileSync(new URL(`../docs/make/scenario-${name}.json`,import.meta.url))))
const privateConfig = {headerSecret:'s'.repeat(32),environment:'sandbox',notifyOrigin:'https://app.example.invalid'}
const input = () => ({headers:{'x-grow-make-secret':privateConfig.headerSecret},contractVersion:'grow-make-v1',registrationId:'a'.repeat(32),fullName:'Test Proof',phone:'0500000000',email:'qa@example.invalid',environment:'sandbox',expectedAmountMinor:36000,currency:'ILS',notifyUrl:privateConfig.notifyOrigin+'/api/webhooks/grow-make/'+'b'.repeat(64)})
test('both setup graphs require private header equality before every Grow action',()=>{
 for(const definition of definitions){
  const id=definition.modules[0].id
  const context={private:privateConfig,[id]:input()}
  assert.equal(actionAllowed(definition,context),true)
  for(const headers of [{},{'x-grow-make-secret':'wrong'}]) assert.equal(actionAllowed(definition,{...context,[id]:{...input(),headers}}),false)
  assert.equal(actionAllowed(definition,{...context,private:{}}),false)
  assert.equal(definition.modules.filter(m=>m.module.startsWith('grow:')).length,1)
  assert.equal(definition.nativeSetup.executionLimits.maximumConcurrentExecutions,1)
  assert.equal(definition.nativeSetup.executionLimits.maximumStartsPerMinute,10)
  assert.equal(definition.nativeSetup.executionLimits.recommendationsOnly,true)
 }
})
test('B rejects foreign environment, amount and every ambiguous or foreign notify destination',()=>{
 const definition=definitions[1], good=input()
 for(const environment of ['production','',undefined])assert.equal(actionAllowed(definition,{private:privateConfig,4:{...good,environment}}),false)
 for(const notifyUrl of [good.notifyUrl+'\n',good.notifyUrl+'\r\n',good.notifyUrl+'?x=1',good.notifyUrl+'#x',good.notifyUrl+'/',good.notifyUrl.replace('https:','http:'),good.notifyUrl.replace('app.example.invalid','app.example.invalid.evil'),good.notifyUrl.replace('/api/','/x/../api/'),good.notifyUrl.replace(/b$/,'B'),good.notifyUrl.replace('/api/','/%61pi/'),good.notifyUrl.replace('app.example.invalid','user@app.example.invalid'),good.notifyUrl.replace('app.example.invalid','app.example.invalid:443'),''])assert.equal(actionAllowed(definition,{private:privateConfig,4:{...good,notifyUrl}}),false)
 assert.equal(actionAllowed(definition,{private:privateConfig,4:{...good,expectedAmountMinor:1}}),false)
 assert.equal(actionAllowed(definition,{private:privateConfig,4:{...good,currency:'USD'}}),false)
 for(const environment of [undefined,'{{PRIVATE_CONFIGURED_ENVIRONMENT}}','other'])assert.equal(actionAllowed(definition,{private:{...privateConfig,environment},4:{...good,environment}}),false)
 const mapper=definition.modules.find(m=>m.module.startsWith('grow:')).config.mapper
 assert.deepEqual(mapper.products.data.map(p=>[p.price,p.quantity]),[[360,1]])
})
test('all dynamic response fields roundtrip JSON serialization and response graph consumes serialized output',()=>{
 for(const definition of definitions){
  const serializer=definition.modules.find(m=>m.module==='structured:CreateJSON')
  const response=definition.modules.find(m=>m.module==='gateway:WebhookRespond')
  assert.equal(response.follows,serializer.id);assert.equal(response.config.mapper.body,'{{6.json}}')
  for(const value of ['quotes " test','backslash \\ test','line\nreturn\rtab\t','שלום 😀','\u0000\u0001\u001f']){
   const context={1:{},2:{data:{}},4:{}}
   for(const mapped of Object.values(serializer.config.object)){
    const path=mapped.slice(2,-2).split('.');let node=context
    for(const key of path.slice(0,-1))node=node[key]??={}
    node[path.at(-1)]=value
   }
   const parsed=JSON.parse(serializeResponse(definition,context))
   assert.deepEqual(Object.keys(parsed),Object.keys(serializer.config.object))
   for(const actual of Object.values(parsed))assert.equal(actual,value)
  }
 }
})
test('ingress trusted peer, missing forwarding, windows, global budget and bounded keys',()=>{
 let now=0
 const limiter=new GrowMakeIngressLimiter(()=>now,{windowMs:60000,perClient:6,global:8,maxClients:2})
 const headers=value=>new Headers(value?{'x-forwarded-for':value}:{})
 for(let n=0;n<6;n++)assert.equal(limiter.attempt(headers(`spoof-${n}, 127.0.0.1`)),0)
 assert.equal(limiter.attempt(headers('new-spoof, 127.0.0.1')),60)
 assert.equal(limiter.attempt(headers()),0)
 assert.equal(limiter.attempt(headers('invalid')),0)
 assert.equal(limiter.attempt(headers('127.0.0.2')),60)
 now=59001;assert.equal(limiter.attempt(headers()),1)
 now=60000;assert.equal(limiter.attempt(headers()),0)
 const bounded=new GrowMakeIngressLimiter(()=>now,{windowMs:60000,perClient:6,global:100,maxClients:2})
 assert.equal(bounded.attempt(headers('127.0.0.1')),0);assert.equal(bounded.attempt(headers('127.0.0.2')),0)
 for(let n=3;n<100;n++)assert.equal(bounded.attempt(headers(`127.0.0.${n}`)),60)
 assert.equal(bounded.attempt(headers('127.0.0.1')),0)
 const global=new GrowMakeIngressLimiter(()=>now,{windowMs:60000,perClient:6,global:2,maxClients:10})
 assert.equal(global.attempt(headers('127.0.0.1')),0);assert.equal(global.attempt(headers('127.0.0.2')),0)
 assert.equal(global.attempt(headers('127.0.0.3')),60)
 now+=60000;assert.equal(global.attempt(headers('127.0.0.3')),0)
})
test('actual route blocks before params, body, Payload, DB and Make in both flag states; six outstanding deliveries survive',async()=>{
 const ts=(await import('typescript')).default
 const source=readFileSync(new URL('../app/api/webhooks/grow-make/[secret]/route.ts',import.meta.url),'utf8')
 const stub=`
 import {GrowMakeIngressLimiter} from ${JSON.stringify(new URL('../offering/grow-make-ingress.ts',import.meta.url).href)};
 export const calls={payload:0,callback:0};
 export let now=0; export const advance=()=>now+=60000;
 const growMakeIngressLimiter=new GrowMakeIngressLimiter(()=>now);
 const config={},getPayload=async()=>{calls.payload++;return {db:{pool:{}}}};
 const handleGrowMakeCallback=async()=>{calls.callback++;return {status:200,result:'duplicate'}};
 const opsLog=()=>{},requestId=()=> 'test';`
 const code=ts.transpileModule(stub+source.replace(/^import .*$/gm,''),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
 const route=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
 const old=process.env.GROW_MAKE_PAYMENTS_ENABLED
 try{
  for(const flag of ['true','false']){
   process.env.GROW_MAKE_PAYMENTS_ENABLED=flag;route.advance()
   for(let n=0;n<60;n++)assert.equal((await route.POST(new Request('http://127.0.0.1/callback',{method:'POST'}),{params:Promise.resolve({secret:'a'.repeat(64)})})).status,200)
   const before={...route.calls}
   const response=await route.POST({headers:new Headers(),get body(){throw Error('body touched')}},{get params(){throw Error('params touched')}})
   assert.equal(response.status,429);assert.equal(response.headers.get('retry-after'),'60');assert.deepEqual(route.calls,before)
   route.advance()
   for(let n=0;n<6;n++)assert.equal((await route.POST(new Request('http://127.0.0.1/callback',{method:'POST'}),{params:Promise.resolve({secret:'a'.repeat(64)})})).status,200)
  }
 }finally{if(old===undefined)delete process.env.GROW_MAKE_PAYMENTS_ENABLED;else process.env.GROW_MAKE_PAYMENTS_ENABLED=old}
})
