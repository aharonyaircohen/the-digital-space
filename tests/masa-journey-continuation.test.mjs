import {setTimeout as delay} from 'node:timers/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {scheduleDateCopy} from '../journey/schedule.ts'
import {masaPaymentStatus} from '../journey/status.ts'
import {syntheticEmail,journeyCaptureDirectory} from '../journey/capture.ts'
import {MAKE_TIMEOUT_MS,callMakeScenario} from '../offering/grow-make.ts'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
test('only the CMS date slot changes; February schedule replaces stale December',()=>{
 const source=', והמחזור מתחיל ביום שני 7.12 בשעה 21:00 (שעון ישראל). '
 const result=scheduleDateCopy(source,'2027-02-01T19:00:00Z')
 assert.match(result,/1[.]2/);assert.match(result,/21:00/);assert.doesNotMatch(result,/7[.]12/)
 assert.ok(result.startsWith(', והמחזור מתחיל '));assert.ok(result.endsWith(' (שעון ישראל). '))
 assert.equal(scheduleDateCopy(source,null),source)
})
test('welcome requires stored approved payment with active enrollment and authenticated owner',async()=>{
 let calls=0
 const db={query:async(sql,args)=>{calls++;assert.deepEqual(args,[28]);assert.match(sql,/e.revoked_at IS NULL/);assert.match(sql,/p.approval_outcome='approved'/);assert.match(sql,/p.paid_at IS NOT NULL/);return {rows:[{id:8,state:'paid'}]}}}
 for(const user of [null,{id:28,role:'admin'},{id:28,role:'learner',disabled:true}])assert.equal((await masaPaymentStatus(db,user)).paid,false)
 assert.equal(calls,0);assert.deepEqual(await masaPaymentStatus(db,{id:28,role:'learner'}),{state:'paid',paid:true,courseId:8})
 assert.equal((await masaPaymentStatus({query:async()=>({rows:[]})},{id:28,role:'learner'})).paid,false)
})
test('Make timeout is 20 seconds and both consent entrypoints allow 60 seconds',async()=>{
 assert.equal(MAKE_TIMEOUT_MS,20000)
 let signal
 const result=await callMakeScenario('https://example.invalid','test',{},async(_url,init)=>{signal=init.signal;await delay(8200,undefined,{signal});return Response.json({status:1})})
 assert.equal(result.ok,true);assert.equal(signal.aborted,false)
 for(const file of ['app/(landing)/courses/[slug]/consent/submit/route.ts','app/(landing)/courses/masa-banishima/consent/submit/route.ts'])assert.match(read(file),/maxDuration = 60/)
})
test('synthetic signup/capture reject real domains and are default off',()=>{
 assert.equal(syntheticEmail('invited@example.com'),true)
 for(const address of ['invited@example.com.evil','invited@example.invalid','invited@real.test','invited@example.com\n'])assert.equal(syntheticEmail(address),false)
 const old=process.env.MASA_JOURNEY_ENABLED;delete process.env.MASA_JOURNEY_ENABLED
 try{assert.equal(journeyCaptureDirectory(),null)}finally{if(old!==undefined)process.env.MASA_JOURNEY_ENABLED=old}
 const source=read('journey/endpoints.ts');assert.match(source,/invitedMasaIdentity/);assert.match(source,/enabledAdmin/);assert.match(source,/sameOrigin/)
})
test('generic consent inputs reuse styled types; one course back link',()=>{
 const consent=read('app/(landing)/courses/[slug]/consent/page.tsx')
 for(const name of ['firstName','lastName','scholarshipCode'])assert.ok(consent.includes('type="text" name="'+name+'"'))
 assert.match(consent,/className="consent-safety"/);assert.match(consent,/className="consent-marketing"/)
 assert.equal((read('app/(learner)/learn/[courseId]/page.tsx').match(/<BackTo href="\/learn">/g)||[]).length,1)
})
