import test from 'node:test'
import assert from 'node:assert/strict'
import {consentMarkup} from './helpers/offering-consent-page.mjs'
import {Window} from 'happy-dom'
test('shared consent renders separate multiline body and required unchecked short label; marketing stays separate',async()=>{
 const old=process.env.PAYLOAD_SECRET;process.env.PAYLOAD_SECRET='synthetic-ui-secret-at-least-32-characters'
 try{
  const html=await consentMarkup({checkoutReady:true,checkboxLabel:'Approved short label'})
  const window=new Window();window.document.write(html)
  const safety=window.document.querySelector('input[name=safety]'),marketing=window.document.querySelector('input[name=marketing]')
  assert.equal(safety.required,true);assert.equal(safety.checked,false)
  assert.equal(safety.closest('label').textContent,'Approved short label')
  const body=window.document.querySelector('p[style]')
  assert.equal(body.style.whiteSpace,'pre-wrap');assert.equal(body.textContent,'Approved fixture consent\nSecond approved line')
  assert.equal(marketing.required,false);assert.equal(marketing.checked,false)
  assert.equal(marketing.closest('label').textContent,'Approved fixture marketing')
  await window.happyDOM.close()
 }finally{if(old===undefined)delete process.env.PAYLOAD_SECRET;else process.env.PAYLOAD_SECRET=old}
})
test('price confirmation reads the authenticated intent price, before a protected provider link',async()=>{
 const html=await consentMarkup({user:{id:9,role:'learner'},query:{intent:'00000000-0000-4000-8000-000000000000'},intentRow:{expected_amount_minor:'100',payment_url:'https://sandbox.grow.link/synthetic'}})
 assert.match(html,/1[.,]00/)
 assert.match(html,/https:\/\/sandbox.grow.link\/synthetic/)
 assert.match(html,/noopener noreferrer/)
 assert.doesNotMatch(html,/<form/)
 await assert.rejects(()=>consentMarkup({user:{id:10,role:'learner'},query:{intent:'00000000-0000-4000-8000-000000000000'}}),/not found/)
})
