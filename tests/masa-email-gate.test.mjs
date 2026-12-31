import assert from 'node:assert/strict'
import test from 'node:test'
import {readEmailConfig} from '../emails/config.ts'
import {isEmailDeliveryAllowed} from '../emails/policy.ts'
import {handleMasaGate} from '../emails/readiness/endpoints.ts'
import {masaCommand} from '../emails/readiness/operations.ts'

test('Masa authorization is default off, exact cohort identity only, conversion remains denied',()=>{
 const config=readEmailConfig({})
 const policy={type:'masa-course',courseSlug:'masa-banishima',templateKey:'cohort-2-welcome',cohortId:2}
 assert.equal(config.masaEnabled,undefined)
 assert.equal(isEmailDeliveryAllowed(config,policy),false)
 assert.equal(isEmailDeliveryAllowed({...config,masaEnabled:true},policy),true)
 for(const extra of [{cohortId:3},{courseSlug:'other'},{templateKey:'welcome'},{type:'conversion'},{test:true}])assert.equal(isEmailDeliveryAllowed({...config,masaEnabled:true},{...policy,...extra}),false)
 assert.throws(()=>readEmailConfig({EMAIL_MASA_ENABLED:'yes'}),/EMAIL_MASA_ENABLED/)
})
test('Masa operations reject anonymous, learner, disabled admin and foreign/missing origin before DB',async()=>{
 const previous=process.env.SERVER_URL
 process.env.SERVER_URL='https://example.invalid'
 try {
  const pool={query(){throw Error('must not query')}}
  for(const [user,headers,status,method] of [
   [null,{},401,'POST'],[{id:1,role:'learner'}, {},403,'POST'],[{id:1,role:'admin',disabled:true},{},403,'POST'],
   [{id:1,role:'admin'},{origin:'https://evil.invalid','sec-fetch-site':'cross-site'},403,'POST'],
   [{id:1,role:'admin'},{},403,'POST'],[{id:1,role:'admin'},{},403,'GET'],
  ]) {
   const response=await handleMasaGate({user,headers:new Headers(headers),method,routeParams:{id:'2'},payload:{db:{pool}}})
   assert.equal(response.status,status)
  }
 } finally {if(previous===undefined)delete process.env.SERVER_URL;else process.env.SERVER_URL=previous}
})
test('draft requires complete Admin source and bounded date offsets; actor cannot be supplied',()=>{
 assert.equal(masaCommand.safeParse({action:'draft'}).success,false)
 assert.equal(masaCommand.safeParse({action:'approve',actor:1}).success,false)
 assert.equal(masaCommand.safeParse({action:'draft',key:'welcome',subject:'Synthetic',body:'Synthetic',trigger:'enrollment',offsetHours:0,windowHours:12}).success,true)
})
