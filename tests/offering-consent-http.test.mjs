import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {Window} from 'happy-dom'
import {consentMarkup} from './helpers/offering-consent-page.mjs'
import {scholarshipFieldLabel} from '../landing/site.ts'

const unavailable='ההרשמה לתשלום אינה זמינה כרגע. אפשר לנסות שוב מאוחר יותר.'
test('HTTP consent route closes ordinary payment, preserves required coupon path, and handles closure',async()=>{
 const previous=process.env.PAYLOAD_SECRET
 process.env.PAYLOAD_SECRET='disposable-consent-http-fixture-secret'
 const server=createServer(async(req,res)=>{
  const state=new URL(req.url,'http://127.0.0.1').searchParams
  const html=await consentMarkup({state:state.get('state')||'open',checkoutReady:state.get('paid')==='true',consent:state.get('consent')!=='false'})
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html)
 })
 try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  for(const [query,formPresent,paid]of [['',true,false],['?paid=true',true,true],['?state=closed',false,false],['?consent=false',false,false]]){
   const response=await fetch(`http://127.0.0.1:${server.address().port}/courses/synthetic-course/consent${query}`)
   assert.equal(response.status,200)
   const html=await response.text(),window=new Window()
   window.document.write(html)
   const form=window.document.querySelector('form')
   assert.equal(!!form,formPresent)
   if(!paid)assert.ok(html.includes(unavailable))
   if(form){
    const code=form.querySelector('[name="scholarshipCode"]'),button=form.querySelector('button')
    assert.equal(code.required,!paid)
    assert.equal(button.textContent,paid?'המשך לתשלום':scholarshipFieldLabel)
    if(!paid){assert.equal(code.checkValidity(),false);code.value='SYNTHETIC';assert.equal(code.checkValidity(),true);assert.ok(!html.includes('המשך לתשלום'))}
   }
   await window.happyDOM.close()
  }
 } finally {
  await new Promise(resolve=>server.close(resolve))
  if(previous===undefined)delete process.env.PAYLOAD_SECRET;else process.env.PAYLOAD_SECRET=previous
 }
})

test('Grow/Make mobile stays optional off flag and reuses approved phone label when required',async()=>{
 const previous={...process.env}
 try{
  process.env.PAYLOAD_SECRET='disposable-consent-http-fixture-secret'
  for(const [enabled,mobile,required] of [['false','true',false],['true','false',false],['true','true',true]]){
   process.env.GROW_MAKE_PAYMENTS_ENABLED=enabled;process.env.GROW_MAKE_REQUIRE_MOBILE=mobile
   const html=await consentMarkup({checkoutReady:true,user:{id:999999,role:'learner'}}),window=new Window()
   window.document.write(html)
   assert.equal(window.document.querySelector('[name=phone]').required,required)
   assert.equal(!!window.document.querySelector('.consent-optional'),!required)
   await window.happyDOM.close()
  }
  process.env.GROW_MAKE_PAYMENTS_ENABLED='true'
  await assert.rejects(()=>consentMarkup({checkoutReady:true}),/redirect:\/login/)
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})
