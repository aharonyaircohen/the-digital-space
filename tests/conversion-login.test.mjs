import test from 'node:test'
import assert from 'node:assert/strict'
import {consentMarkup} from './helpers/offering-consent-page.mjs'

test('anonymous conversion email links continue through login and preserve the clean consent destination',async()=>{
 await assert.rejects(()=>consentMarkup({conversion:true}),/redirect:\/login\?next=%2Fcourses%2Fsynthetic-course%2Fconsent/)
})
test('after login, a verified authorized session renders consent while an ineligible identity stays closed',async()=>{
 const prior=process.env.PAYLOAD_SECRET;process.env.PAYLOAD_SECRET='local-conversion-page-fixture-secret'
 try {
  const html=await consentMarkup({conversion:true,user:{id:2,role:'learner',_strategy:'google-learner-session'}})
  assert.match(html,/id="consent-form"/)
  const denied=await consentMarkup({conversion:true,user:{id:3,role:'admin'}})
  assert.doesNotMatch(denied,/id="consent-form"/)
 } finally {if(prior===undefined)delete process.env.PAYLOAD_SECRET;else process.env.PAYLOAD_SECRET=prior}
})
