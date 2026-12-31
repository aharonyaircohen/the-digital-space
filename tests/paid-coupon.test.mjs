import test from 'node:test'
import assert from 'node:assert/strict'
import {paidCouponAmount} from '../landing/paid-coupon.ts'
import {growMakeCreationRequest,evaluateGrowMakeDecision,normalizeGrowMakeCallback,growMakeHash} from '../offering/provider.ts'
import {readFileSync} from 'node:fs'
const coupon={id:1,code:'TEST',course_id:8,final_price_minor:100,allowed_email:' Allowed@Example.invalid ',active:true,expires_at:null,uses:0,max_uses:1}
test('fixed 1 ILS coupon accepts only normalized account and bounded whole agorot',()=>{
 assert.equal(paidCouponAmount(coupon,'allowed@example.invalid',36000),100)
 for(const patch of [{final_price_minor:null},{final_price_minor:0},{final_price_minor:99},{final_price_minor:100.5},{final_price_minor:36000},{active:false},{uses:1},{expires_at:new Date(0)}])assert.equal(paidCouponAmount({...coupon,...patch},'allowed@example.invalid',36000),null)
 assert.equal(paidCouponAmount(coupon,'other@example.invalid',36000),null)
 assert.equal(paidCouponAmount(undefined,'allowed@example.invalid',36000),null)
})
test('server intent amount is sent and exact approved callback evidence is required',()=>{
 const fixture=JSON.parse(readFileSync(new URL('../docs/specs/fixtures/sandbox-callback-proof130a.json',import.meta.url)))
 const reference='a'.repeat(32)
 const intent={id:'00000000-0000-4000-8000-000000000000',provider:'grow_make',reference,environment:'sandbox',price_minor:36000,expected_amount_minor:100,currency:'ILS',status:'created',payment_id:null,expires_at:'2100-01-01',consent_snapshot:{approved:true}}
 const binding={reference,environment:'sandbox',payment_link_process_id:'91604',payment_link_process_token_hash:growMakeHash('0'.repeat(32))}
 const raw={...fixture.body,data:{...fixture.body.data,sum:'1',customFields:{cField1:reference}}}
 const callback=normalizeGrowMakeCallback(raw).value
 assert.equal(evaluateGrowMakeDecision({intent,binding,callback,previous:null}).kind,'accept')
 for(const patch of [{amountMinor:36000},{amountMinor:99},{approval:null},{reference:'b'.repeat(32)},{paymentLinkProcessId:'wrong'}])assert.notEqual(evaluateGrowMakeDecision({intent,binding,callback:{...callback,...patch},previous:null}).kind,'accept')
 assert.notEqual(evaluateGrowMakeDecision({intent:{...intent,currency:'USD'},binding,callback,previous:null}).kind,'accept')
 const input={intentId:intent.id,reference,environment:'sandbox',firstName:'Synthetic',lastName:'Learner',email:'qa@example.invalid',phone:null,notifyUrl:'https://example.invalid/api/webhooks/grow-make/'+'b'.repeat(64),requireMobile:false,expectedAmountMinor:100}
 assert.equal(growMakeCreationRequest(input).value.expectedAmountMinor,100)
 for(const amount of [0,99,100.5,36001])assert.equal(growMakeCreationRequest({...input,expectedAmountMinor:amount}).ok,false)
})
