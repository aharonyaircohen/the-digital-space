import {readFile} from 'node:fs/promises'
import {catalogMetadataSeed} from '../site/seed.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {decimalToMinor,resolveCourseOffering,formatOfferingDate,scheduleErrors,validGrowUrl} from '../offering/domain.ts'
import {intentReceiptReason} from '../offering/store.ts'
import {csrfToken,validCsrf,sameOrigin,boundedConsentForm} from '../offering/request.ts'
import {signScreeningPass,readScreeningPass} from '../offering/screening.ts'
import {correlationReady,providerReference,checkoutProviderUrl} from '../offering/provider.ts'
const base=()=>({id:42,slug:'synthetic-course',state:'draft',commerce:{reconciled:true,priceMinor:52000,currency:'ILS',growPageId:'page',growPageUrl:'https://pay.grow.link/fixture',registrationMode:'open',revision:4,verificationPolicy:'intentRequired'},landing:{enabled:true,published:true,consentRevision:'approved-v1'}})
const at=new Date('2026-03-27T00:00:00Z')
test('decimal conversion rejects precision, signs, exponential, malformed and nonfinite amounts without rounding',()=>{
 for(const [input,expected]of [['0',0],['0.01',1],['520',52000],['520.5',52050],['99999999.99',9999999999],['520.001',null],['-1',null],['1e2',null],['NaN',null],['Infinity',null],['',null],[null,null],[' 5',null]])assert.equal(decimalToMinor(input),expected)
})
test('resolver closes incomplete courses, ignores learner publishing, uses one local CTA and ILS price',()=>{
 assert.equal(resolveCourseOffering({id:1}).state,'closed')
 const c=base(),r=resolveCourseOffering(c,at)
 assert.equal(r.state,'open');assert.equal(r.cta,'/courses/synthetic-course/consent');assert.ok(r.priceLabel.includes('520'))
 assert.equal(r.checkoutReady,false);assert.equal(resolveCourseOffering(c,at,{correlationReady:true}).checkoutReady,true)
 for(const key of ['enabled','published','consentRevision']){const c=base();c.landing[key]=null;assert.equal(resolveCourseOffering(c,at).state,'closed')}
 for(const change of [{archivedAt:'2026-01-01'},{registrationPaused:true},{commerce:{...c.commerce,reconciled:false}}])assert.equal(resolveCourseOffering({...c,...change},at).state,'closed')
 assert.equal(resolveCourseOffering(c,at,{forceClosed:true,correlationReady:true}).state,'closed')
})
test('scheduled interval is half-open and timezone/DST rendering uses instants',()=>{
 const c=base();Object.assign(c.commerce,{registrationMode:'scheduled',opensAt:'2026-03-27T00:00:00Z',closesAt:'2026-03-27T01:00:00Z'})
 for(const [time,state]of [['2026-03-26T23:59:59.999Z','closed'],['2026-03-27T00:00:00Z','open'],['2026-03-27T00:59:59.999Z','open'],['2026-03-27T01:00:00Z','closed']])assert.equal(resolveCourseOffering(c,new Date(time)).state,state)
 assert.match(formatOfferingDate('2026-03-26T23:59:00Z'),/1:59/)
 assert.match(formatOfferingDate('2026-03-27T00:00:00Z'),/3:00/)
 assert.ok(scheduleErrors({timeZone:'invalid/zone'}).includes('invalid_time_zone'))
 assert.ok(scheduleErrors({datesAnnounced:true}).includes('missing_dates'))
 assert.ok(scheduleErrors({startsAt:'2026-01-02T00:00:00Z',endsAt:'2026-01-01T00:00:00Z'}).includes('invalid_schedule_order'))
 assert.ok(scheduleErrors({startsAt:'2026-01-01T01:00:00'}).includes('invalid_startsAt'))
})
test('interest requires the existing explicit approval flag, and emergency closure never opens a course',()=>{
 const c=base();c.commerce.registrationMode='interest'
 assert.equal(resolveCourseOffering(c,at).state,'closed');c.interestFormOpen=true
 assert.equal(resolveCourseOffering(c,at).state,'interest');assert.equal(resolveCourseOffering(c,at).cta,'/courses/synthetic-course/interest')
 assert.equal(resolveCourseOffering(c,at,{forceClosed:true}).state,'closed')
})
test('Grow host/credential boundary and disabled adapter never claim unproven metadata support',()=>{
 assert.equal(validGrowUrl('https://pay.grow.link/x'),true)
 for(const url of ['http://pay.grow.link/x','https://pay.grow.link.evil.invalid/x','https://user:pass@pay.grow.link/x','https://pay.grow.link:8443/x','https://example.invalid/x'])assert.equal(validGrowUrl(url),false)
 assert.equal(correlationReady,false);assert.equal(checkoutProviderUrl('https://pay.grow.link/x','id'),null)
 for(const raw of [{reference:'fake'},{metadata:{intent:'fake'}},{dynamicFields:[{key:'intent',value:'fake'}]}])assert.deepEqual(providerReference(raw),{kind:'missing'})
})
test('immutable intent verifies course, pinned page, minimum minor sum, expiry and screening evidence independent of current closure',()=>{
 const intent={id:'fixture',course_id:42,expected_page_id:'page',price_minor:'52000',expires_at:'2026-04-01T00:00:00Z',login_email:'learner@proof.invalid',status:'created',payment_id:null,consent_snapshot:{wording:'retained'}}
 const receipt={pageId:'page',sum:'521.00',loginEmail:'different@proof.invalid'}
 assert.equal(intentReceiptReason(intent,receipt,42,at.toISOString()),null,'email does not correlate or replace immutable identity')
 for(const [change,reason]of [[{sum:'519.99'},'sum_mismatch'],[{sum:'520.001'},'sum_mismatch'],[{sum:'-520'},'sum_mismatch'],[{pageId:'wrong'},'page_mismatch']])assert.equal(intentReceiptReason(intent,{...receipt,...change},42,at.toISOString()),reason)
 assert.equal(intentReceiptReason(intent,receipt,43,at.toISOString()),'course_mismatch')
 assert.equal(intentReceiptReason(intent,receipt,42,intent.expires_at),'intent_expired')
 assert.equal(intentReceiptReason({...intent,screening_policy:'v1'},receipt,42,at.toISOString()),'evidence_missing')
})
test('CSRF is route/time/MAC bound; origin and duplicate/unknown fields fail closed',()=>{
 const secret='phase4-disposable-test-secret-0000000000',token=csrfToken('synthetic-course',secret,1000)
 assert.equal(validCsrf(token,'synthetic-course',secret,1001),true)
 for(const [value,slug,s,now]of [[token,'wrong',secret,1001],[token+'x','synthetic-course',secret,1001],[token,'synthetic-course','wrong',1001],[token,'synthetic-course',secret,999],[token,'synthetic-course',secret,1801000]])assert.equal(validCsrf(value,slug,s,now),false)
 assert.equal(sameOrigin(new Request('https://proof.invalid/x',{headers:{origin:'https://proof.invalid'}}),'https://proof.invalid'),true)
 assert.equal(sameOrigin(new Request('https://proof.invalid/x',{headers:{origin:'https://evil.invalid'}}),'https://proof.invalid'),false)
 const form=new FormData();form.append('email','buyer@proof.invalid');assert.equal(boundedConsentForm(form),true)
 form.append('priceMinor','1');assert.equal(boundedConsentForm(form),false);form.delete('priceMinor');form.append('email','other@proof.invalid');assert.equal(boundedConsentForm(form),false)
})
test('screening pass cannot cross course/revision or outlive the accepted window',()=>{
 const secret='phase4-disposable-test-secret-0000000000',token=signScreeningPass('one','v1',42,secret,1000)
 assert.equal(readScreeningPass(token,'one','v1',secret,1001),42)
 for(const [slug,revision,time]of [['two','v1',1001],['one','v2',1001],['one','v1',1801000]])assert.equal(readScreeningPass(token,slug,revision,secret,time),null)
 assert.equal(readScreeningPass(token+'x','one','v1',secret,1001),null)
})

test('generic interest CTA reuses established catalog wording',async()=>{
 const source=await readFile(new URL('../app/(landing)/courses/[slug]/page.tsx',import.meta.url),'utf8')
 const label=source.match(/offering.state==='interest'\?'([^']+)'/)?.[1]
 assert.equal(label,catalogMetadataSeed.find(course=>course.display==='comingSoon').buttonLabel)
})
