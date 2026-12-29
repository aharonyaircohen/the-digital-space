import test from 'node:test'
import assert from 'node:assert/strict'
import {waterSeed} from '../site/seed.ts'
import {waterRequestLabel, courseOpeningRequest, courseOpeningSource} from '../site/water-request.ts'
import {submitSiteInterest} from '../site/interest.ts'

function fixture() {
  // Legacy CMS water-updates section: /water no longer renders a notify form,
  // but previously stored signup rows and the POST route remain supported.
  const page=structuredClone(waterSeed)
  page.sections[0].primaryLabel='לעדכון כשהקורס ייפתח'
  page.sections[0].primaryHref='#water-updates'
  page.sections.push({type:'cta',anchor:'water-updates',title:'עדכון כשהקורס נפתח',
    signup:{enabled:true,topic:'water',nameLabel:'שם',emailLabel:'מייל',
      consentLabel:'אשמח לקבל עדכונים',submitLabel:'שליחה',successMessage:'נשמר',errorMessage:'שגיאה'}})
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

test('real HTTP POST route forwards the focused request and redirects without sending',async()=>{
  const {readFileSync}=await import('node:fs')
  const {createRequire}=await import('node:module')
  const {default:ts}=await import('typescript')
  const {boundedSiteForm,siteRequestOrigin}=await import('../site/form.ts')
  const {parseInterestForm}=await import('../landing/interest-parse.ts')
  const {validPagePath}=await import('../site/validation.ts')
  const require=createRequire(import.meta.url),d=fixture(),mod={exports:{}}
  const code=ts.transpileModule(readFileSync(new URL('../app/site/updates/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
  const load=path=>path==='payload'?{getPayload:async()=>d.payload}:path==='@payload-config'?{default:{}}
    :path.includes('site/form')?{boundedSiteForm,siteRequestOrigin}:path.includes('interest-parse')?{parseInterestForm}
    :path.includes('coupon-rate')?{clientIpFromHeaders:()=>d.input.ip}:path.includes('site/interest')?{submitSiteInterest}
    :path.includes('site/validation')?{validPagePath}:require(path)
  new Function('require','module','exports',code)(load,mod,mod.exports)
  const origin='http://127.0.0.1:8977'
  for(const marketingOptIn of [false,true]){
    const body=new URLSearchParams({name:d.input.name,email:d.input.email,path:'/water',section:d.input.section,request:courseOpeningRequest})
    if(marketingOptIn)body.set('marketing','on')
    const response=await mod.exports.POST(new Request(origin+'/site/updates',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body}))
    assert.equal(response.status,303)
    assert.match(response.headers.get('location'),/^\/water\?sent=water-2#updates-water-2$/)
    assert.equal(d.writes.at(-1).source,courseOpeningSource)
    assert.equal(d.writes.at(-1).marketingOptIn,marketingOptIn)
  }
  const count=d.writes.length
  const response=await mod.exports.POST(new Request(origin+'/site/updates',{method:'POST',headers:{origin:'https://foreign.example.invalid','content-type':'application/x-www-form-urlencoded'},body:'request=course_opening'}))
  assert.equal(response.status,400)
  assert.equal(d.writes.length,count)
})
