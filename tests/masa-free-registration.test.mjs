import assert from 'node:assert/strict'
import test from 'node:test'
import {parse as parseCsv} from 'csv-parse/sync'
import {parseCourseSubmission} from '../waitlist/course-profile.ts'
import {configurationSchema,priceStagesSchema} from '../waitlist/schema.ts'
import {masaCopy,masaSlug} from '../waitlist/masa-copy.ts'
import {resolveCourseOffering} from '../offering/domain.ts'
import {waitlistEndpoints} from '../waitlist/endpoints.ts'
import {masaRegistrationSeedSQL} from '../waitlist/masa-seed.ts'
const base={fullName:'Local QA',email:'qa@example.invalid'}
test('Masa name and email required, including server rejection of forged phones',()=>{
  assert.equal(parseCourseSubmission(masaSlug,base).email,base.email)
  for(const input of [{email:base.email},{...base,fullName:''},{fullName:'Local QA'}, {...base,email:'invalid'}, {...base,email:'',phone:'0541234567'}, {...base,phone:''}, {...base,phone:'0541234567'}])assert.throws(()=>parseCourseSubmission(masaSlug,input))
  assert.equal(parseCourseSubmission('other',{fullName:'Legacy',phone:'0541234567'}).phone,'+972541234567')
  assert.equal(parseCourseSubmission(masaSlug,{...base,honeypot:'bot'}).honeypot,'bot')
})
test('display stages support 0/1/2, require label and finite nonnegative amount, optional note',()=>{
  for(const count of [0,1,2])assert.equal(priceStagesSchema.parse(masaCopy.stages.slice(0,count)).length,count)
  for(const stages of [[{label:'',amount:360}],[{label:'Valid',amount:-1}],[{label:'Valid',amount:Infinity}],Array(3).fill(masaCopy.stages[0])])assert.equal(priceStagesSchema.safeParse(stages).success,false)
  assert.ok(configurationSchema.safeParse({headline:'Title',shortDescription:masaCopy.intro,confirmationMessage:masaCopy.confirmation,wordingVersion:'v1',priceStages:masaCopy.stages,expectedRevision:0}).success)
})
test('undated Masa never opens checkout despite open commerce or conversion; date alone is not activation',()=>{
  const course={id:100,slug:masaSlug,commerce:{priceMinor:36000,currency:'ILS',growPageUrl:'https://pay.grow.link/test',growPageId:'fixture',reconciled:true,registrationMode:'open',verificationPolicy:'intentRequired'},landing:{enabled:true,published:true,consentRevision:'approved'}}
  for(const schedule of [undefined,{datesAnnounced:false},{datesAnnounced:true},{datesAnnounced:true,startsAt:'invalid'}])for(const conversion of [undefined,{state:'public_open',capacity:null,startsAt:null,expiresAt:null}]){
    const result=resolveCourseOffering({...course,schedule:{...schedule,paymentRequiresDates:true},conversion},new Date(),{correlationReady:true})
    assert.equal(result.checkoutReady,false);assert.equal(result.cta,null);assert.ok(result.readinessErrors.includes('payment_date_required'))
  }
  assert.equal(resolveCourseOffering({...course,commerce:{...course.commerce,registrationMode:'interest'},schedule:{paymentRequiresDates:true,datesAnnounced:true,startsAt:'2027-01-01T18:00:00Z',endsAt:'2027-01-07T20:00:00Z'}}).checkoutReady,false)
})
test('CSV endpoint denies anonymous and learner before DB and allows admin with formula-safe required columns',async()=>{
  const endpoint=waitlistEndpoints.find(endpoint=>endpoint.path==='/waitlist/export')
  for(const user of [null,{id:5,role:'learner'},{id:6,role:'admin',disabled:true}])assert.equal((await endpoint.handler({user,payload:{db:{pool:{query(){throw Error('must not query')}}}}})).status,403)
  const oldSecret=process.env.WAITLIST_RATE_SECRET;process.env.WAITLIST_RATE_SECRET='q'.repeat(32)
  const prior=process.env.WAITLIST_EXCLUDED_EMAILS;process.env.WAITLIST_EXCLUDED_EMAILS='excluded@example.invalid'
  try {
    const db={async query(sql){if(sql.includes('SELECT e.*'))return {rows:[{full_name:'=1+1',email_normalized:'qa@example.invalid',course_title:'Masa',created_at:new Date('2026-12-29T00:00:00Z')},{full_name:null,email_normalized:null,phone_normalized:'+12025550115',course_title:'Masa'}]};return {rows:[{count:1}]}},release(){}}
    const response=await endpoint.handler({user:{id:5,role:'admin',disabled:false},url:'http://127.0.0.1/admin/api/waitlist/export?course=100',payload:{db:{pool:{query:async()=>({rows:[{count:1}]}),connect:async()=>db}}}})
    assert.equal(response.status,200)
    const csv=await response.text()
    for(const column of ['full_name','email_normalized','created_at','course_title'])assert.ok(csv.includes(column))
    const records=parseCsv(csv,{bom:true,columns:true});assert.equal(records[1].full_name,'');assert.equal(records[1].email_normalized,'');assert.equal(records[1].phone_normalized,"'+12025550115")
    assert.ok(csv.includes("'=1+1"));assert.ok(csv.includes('2026-12-29T00:00:00.000Z'))
  } finally {if(oldSecret===undefined)delete process.env.WAITLIST_RATE_SECRET;else process.env.WAITLIST_RATE_SECRET=oldSecret;if(prior===undefined)delete process.env.WAITLIST_EXCLUDED_EMAILS;else process.env.WAITLIST_EXCLUDED_EMAILS=prior}
})
test('approved copy seed is exact slug and additive, with no contact writes or destructive DDL',()=>{
  const sql=masaRegistrationSeedSQL()
  assert.ok(sql.includes("WHERE slug='masa-banishima'"))
  for(const key of ['badge','details','description','cardCta','intro','hint','note','confirmation'])assert.ok(sql.includes(masaCopy[key].replaceAll("'","''")))
  assert.doesNotMatch(sql,/\b(?:DROP|DELETE|TRUNCATE)\b/i)
  assert.doesNotMatch(sql,/UPDATE course_waitlist_entries|ALTER TABLE course_waitlist_entries/)
})

test('real registration form renders exact approved labels, instructions, CTA and confirmation; prices render 0/1/2',async()=>{
  await import('./register-tsx.cjs')
  const {createRequire}=await import('node:module')
  const require=createRequire(import.meta.url)
  const {createElement}=await import('react')
  const {renderToStaticMarkup}=await import('react-dom/server')
  const {waitlistFormProfile}=await import('../waitlist/course-profile.ts')
  const {WaitlistForm}=require('../app/(landing)/courses/[slug]/waitlist/waitlist-form.tsx')
  const {PriceStages}=require('../waitlist/price-stages.tsx')
  const props={slug:masaSlug,profile:waitlistFormProfile(masaSlug),formHint:masaCopy.hint,submitNote:masaCopy.note,confirmation:masaCopy.confirmation}
  const html=renderToStaticMarkup(createElement(WaitlistForm,props))
  for(const text of ['מה צריך כדי להירשם: שם ומייל.','אין תשלום עכשיו. התאריך והאפשרות לשלם יישלחו למייל שלך.'])assert.ok(html.includes(text))
  assert.ok(html.includes('>שם</label>'));assert.ok(html.includes('>מייל</label>'));assert.ok(html.includes('>להרשמה</button>'))
  assert.doesNotMatch(html,/name="phone"/)
  const confirmed=renderToStaticMarkup(createElement(WaitlistForm,{...props,confirmed:true}))
  assert.ok(confirmed.includes('נרשמת למסע בנשימה. כשייקבע התאריך נשלח אליך מייל עם הפרטים ועם האפשרות לשלם. עד אז אין שום התחייבות.'))
  for(const count of [0,1,2]){
    const prices=renderToStaticMarkup(createElement(PriceStages,{stages:masaCopy.stages.slice(0,count)}))
    if(count===0)assert.equal(prices,'')
    else{assert.ok(prices.includes('data-price-stages="'+count+'"'));assert.equal(prices.split('360 ₪').length-1,count)}
  }
})

test('payment date requirement is course-configured and legacy undated commerce stays open',()=>{
  const ready={id:101,commerce:{priceMinor:36000,currency:'ILS',growPageUrl:'https://pay.grow.link/test',growPageId:'fixture',reconciled:true,registrationMode:'open',verificationPolicy:'intentRequired'},landing:{enabled:true,published:true,consentRevision:'approved'}}
  for(const slug of ['other-live-course','chronic-dehydration',masaSlug]) {
    for(const paymentRequiresDates of [undefined,false,true]) {
      const course={...ready,slug,schedule:{paymentRequiresDates,datesAnnounced:false}}
      const result=resolveCourseOffering(course,new Date(),{correlationReady:true})
      assert.equal(result.checkoutReady,paymentRequiresDates!==true)
      assert.equal(result.state,paymentRequiresDates===true?'closed':'open')
    }
    const dated={...ready,slug,schedule:{paymentRequiresDates:true,datesAnnounced:true,startsAt:'2027-01-01T18:00:00Z',endsAt:'2027-01-07T20:00:00Z'}}
    assert.equal(resolveCourseOffering(dated,new Date(),{correlationReady:true}).checkoutReady,true)
    assert.equal(resolveCourseOffering({...dated,commerce:{...dated.commerce,registrationMode:'closed'}},new Date(),{correlationReady:true}).checkoutReady,false)
    assert.equal(resolveCourseOffering(dated,new Date(),{correlationReady:false}).checkoutReady,false)
  }
})
