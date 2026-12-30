'use strict';
const C=require('./common.cjs'),{assert,fs}=C;
async function prepare(c){
 const s=C.read('state.json');assert(s.lastDeploy?.label==='activate'&&!s.deployPending,'activation-not-live');await C.idle();
 c=c||await C.client();assert.equal((await c.call('/admin/api/lessons?where[course][equals]=8&limit=100')).totalDocs,0);
 if(!s.policyKey){s.policyKey='TEST-t135-'+Date.now();C.write('state.json',s);const wording='TEST ONLY - sandbox consent, not real terms';await c.call('/admin/api/offering-policies','POST',{key:s.policyKey,kind:'consent',snapshot:{wording,wordingVersion:'TEST ONLY t135-v1',marketingWording:wording,marketingWordingVersion:'TEST ONLY t135-marketing-v1'},approvalReference:'tasks#135 Chief 2026-12-30 17:39 and 19:25'});}
 await c.call('/admin/api/courses/8','PATCH',{commerce:{priceMinor:36000,currency:'ILS'},landing:{consentRevision:s.policyKey}});
 const cohort=(await C.settings(c)).cohorts.find(h=>Number(h.id)===2);assert(cohort&&Number(cohort.course_id)===8&&cohort.delivery_type==='live'&&cohort.time_zone==='Asia/Jerusalem','reuse-course8-live-Jerusalem-cohort2-required');s.cohortId=2;C.write('state.json',s);
 if(!s.openResult){const w=await c.call('/admin/api/waitlist-conversion/courses/8');s.openAttempted=true;s.openCommandId=C.crypto.randomUUID();C.write('state.json',s);s.openResult=await c.call('/admin/api/waitlist-conversion/courses/8/journey-open','POST',{csrf:w.csrf,commandId:s.openCommandId,expectedRevision:Number(w.offering?.revision??0),cohortId:s.cohortId,startsAt:'2027-02-01T21:00:00+02:00',endsAt:'2027-02-07T23:59:59+02:00',publishReviewedCourse:true});C.write('state.json',s);}
 await c.call('/admin/api/masa-email-gate/'+s.cohortId,'POST',{action:'approve'});
 C.write('readiness.json',await c.call('/admin/api/masa-email-gate/'+s.cohortId));
 C.write('capture-result.json',await c.call('/admin/api/masa-journey','POST',{action:'capture'}));
 const captures=await c.call('/admin/api/masa-journey'),p=C.read('participant.json');C.write('captures.json',captures);
 const email=captures.captures.find(e=>e.kind==='opening'&&e.to===p.email);assert(email,'date-email-missing');assert(email.text.includes('February 2027'));assert(email.text.includes('21:00'));C.write('date-email.txt',email.text);C.write('date-email.html',email.html);
 const course=await C.course(c);assert.equal(course.state,'published');assert.equal(course.commerce.priceMinor,36000);assert.equal(course.landing.consentRevision,s.policyKey);C.write('prepared.json',{at:new Date().toISOString(),course,settings:await C.settings(c),workspace:await c.call('/admin/api/waitlist-conversion/courses/8'),paymentLinkCreated:false});
 console.log('Prepared: published course8, February live cohort, readiness approved and date email exported. No signup ticket, consent or payment link.');
}
module.exports={prepare};
if(require.main===module)console.log('Use hosted.cjs; preparation stays in the same browser journey.');
