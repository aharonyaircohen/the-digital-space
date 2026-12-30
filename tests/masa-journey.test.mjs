import test from 'node:test'
import assert from 'node:assert/strict'
import {masaJourneyEnabled,masaConsentPath} from '../journey/policy.ts'
import {invitedMasaIdentity} from '../journey/invitation.ts'
import {resolveLearnerIdentity} from '../auth/learner-identity.ts'
test('Masa journey is strictly opt in',()=>{
 for(const value of [undefined,'','false','1','TRUE'])assert.equal(masaJourneyEnabled({MASA_JOURNEY_ENABLED:value}),false)
 assert.equal(masaJourneyEnabled({MASA_JOURNEY_ENABLED:'true'}),true)
})
test('invited verified OAuth email only; off and unrelated intents perform no query',async()=>{
 const old=process.env.MASA_JOURNEY_ENABLED
 try{
  let calls=0
  const db={query:async(sql,values)=>{calls++;assert.deepEqual(values,['invited@example.invalid']);assert.match(sql,/i.opening_revision/);assert.match(sql,/i.expires_at=o.expires_at/);assert.match(sql,/e.unsubscribed_at IS NULL/);return {rows:[{id:1}]}}}
  const identity={email:' INVITED@example.invalid ',email_verified:true}
  delete process.env.MASA_JOURNEY_ENABLED
  assert.equal(await invitedMasaIdentity(db,identity,masaConsentPath),false)
  process.env.MASA_JOURNEY_ENABLED='true'
  for(const [claims,path] of [[identity,undefined],[identity,'/courses/other/consent'],[{...identity,email_verified:false},masaConsentPath]])assert.equal(await invitedMasaIdentity(db,claims,path),false)
  assert.equal(calls,0)
  assert.equal(await invitedMasaIdentity(db,identity,masaConsentPath),true)
  for(const rows of [[],[{id:1},{id:2}]])assert.equal(await invitedMasaIdentity({query:async()=>({rows})},identity,masaConsentPath),false)
  let created=0
  const records={bySubject:async()=>null,byEmail:async()=>[],create:async()=>{created++;return 91},bind:async()=>{}}
  assert.deepEqual(await resolveLearnerIdentity({sub:'verified',...identity},records,await invitedMasaIdentity(db,identity,masaConsentPath)),{id:91})
  assert.equal(created,1)
 }finally{if(old===undefined)delete process.env.MASA_JOURNEY_ENABLED;else process.env.MASA_JOURNEY_ENABLED=old}
})

import {restoreMasaJourney} from '../journey/restore.ts'
test('Staging restoration is disabled outside the explicit capture journey before any DB access',async()=>{
 const old=process.env.MASA_JOURNEY_ENABLED
 delete process.env.MASA_JOURNEY_ENABLED
 try {await assert.rejects(()=>restoreMasaJourney({},1,8,{commandId:'synthetic',expectedRevision:0}),/staging_capture_required/)}
 finally {if(old!==undefined)process.env.MASA_JOURNEY_ENABLED=old}
})
