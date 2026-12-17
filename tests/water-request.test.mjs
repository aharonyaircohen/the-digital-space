import test from 'node:test'
import assert from 'node:assert/strict'
import {waterSeed} from '../site/seed.ts'
import {waterRequestLabel, courseOpeningRequest, courseOpeningSource} from '../site/water-request.ts'
import {submitSiteInterest} from '../site/interest.ts'

function fixture() {
  const page=structuredClone(waterSeed)
  page.sections.forEach((s,i)=>{s.id='water-'+i})
  const signup=page.sections.find(s=>s.signup?.enabled)
  const existing=[{source:'site_updates',slug:'site-water',marketingOptIn:true}]
  const before=structuredClone(existing), writes=[]
  const payload={find:async()=>({docs:[page]}),create:async({data})=>{writes.push(data)},
    update:async()=>assert.fail('never update existing evidence'),delete:async()=>assert.fail('never delete'),
    db:{pool:{connect:async()=>({query:async()=>({rows:[{count:'0'}]}),release(){}})}}}
  const input={name:'Fixture',email:'water@example.invalid',phone:null,marketingOptIn:false,honeypot:'',path:'/water',section:signup.id,ip:'127.0.0.1',request:courseOpeningRequest}
  return {page,signup,payload,input,writes,existing,before}
}
test('water opening request and optional general consent are stored independently, preserving old rows',async()=>{
  const d=fixture()
  const label=waterRequestLabel('/water',d.page.sections,d.signup)
  assert.equal(label,d.page.sections[0].primaryLabel)
  for(const marketingOptIn of [false,true]) {
    assert.equal(await submitSiteInterest(d.payload,{...d.input,marketingOptIn}),'stored')
    assert.deepEqual(d.writes.at(-1),{name:d.input.name,email:d.input.email,phone:null,slug:'site-water',marketingOptIn,
      marketingWording:d.signup.signup.consentLabel,marketingWordingVersion:'site-water-20261217',source:courseOpeningSource})
  }
  assert.deepEqual(d.existing,d.before)
})
test('legacy/general requests retain the consent requirement and source',async()=>{
  const d=fixture()
  assert.equal(await submitSiteInterest(d.payload,{...d.input,request:undefined}),'invalid')
  assert.equal(await submitSiteInterest(d.payload,{...d.input,request:undefined,marketingOptIn:true}),'stored')
  assert.equal(d.writes[0].source,'site_updates')
  assert.equal(d.writes[0].marketingWordingVersion,'site-20261215')
  d.signup.signup.topic='space'
  assert.equal(await submitSiteInterest(d.payload,d.input),'invalid')
  assert.equal(await submitSiteInterest(d.payload,{...d.input,request:undefined,marketingOptIn:false}),'invalid')
})
test('focused request refuses tampered scope, missing copy and disabled signup without writes',async()=>{
  for(const change of [d=>{d.input.request='anything'},d=>{d.input.path='/'},d=>{d.input.section='missing'},
    d=>{d.signup.signup.enabled=false},d=>{d.page.sections[0].primaryLabel=''},d=>{d.page.sections[0].primaryHref='#other'}]) {
    const d=fixture();change(d)
    assert.equal(await submitSiteInterest(d.payload,d.input),'invalid')
    assert.deepEqual(d.writes,[])
  }
  const d=fixture()
  assert.equal(await submitSiteInterest(d.payload,{...d.input,honeypot:'bot'}),'stored')
  assert.deepEqual(d.writes,[])
})
