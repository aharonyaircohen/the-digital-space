import assert from 'node:assert/strict'
import { getPayload, handleEndpoints } from 'payload'
import config from '../payload.config'
import { googleAdminAttemptCookie, googleAdminCookie, googleAdminPilot, stripGoogleAdminCookies } from '../auth/google-admin-config'
import { googleOwnerProvisionSource, ownerSubjectDigest, provisionGoogleOwner } from '../auth/google-owner-binding'
import { adminStore } from '../auth/google-admin-store'
import { buildGoogleAdminHandlers } from '../auth/google-admin-handlers'
import { googleSessionCookie, store } from '../auth/google-store'
import { protectedPdfHref } from '../app/(learner)/_components/protected-media'
import { minimalPDF } from './fixture-pdf.mjs'
import { proveWithChromium } from './google-owner-browser-fixture.mts'

const payload=await getPayload({config})
const origin='https://tdspace.onrender.com', client='123-fixture.apps.googleusercontent.com'
const issuer='https://accounts.google.com', ownerSubject='fixture-owner-stable-subject'
const password='fixture-password-not-a-real-secret'
let claims: Record<string,unknown>={}
const controller=buildGoogleAdminHandlers({config:googleAdminPilot,
  async store(settings){return adminStore(payload,settings)}, async verify(){return claims}, audit() {}})
const request=(path:string,init:RequestInit={})=>new Request(origin+path,init)
const as=async(path:string,cookie='',method='GET',body?:BodyInit)=>{
  const headers=new Headers({cookie,origin})
  const legacy=path.startsWith('/api/')
  const url=legacy?'/admin'+path:path
  return handleEndpoints({config,path:url,request:request(path,{method,body,headers:legacy?stripGoogleAdminCookies(headers):headers})})
}
const me=async(path:string,cookie:string)=>(await (await as(path,cookie)).json()).user
const cookiePart=(r:Response,name:string)=>r.headers.getSetCookie().find(x=>x.startsWith(name+'='))?.split(';')[0]||''
const post=(path:string,cookie='',body?:BodyInit)=>request(path,{method:'POST',headers:{origin,cookie},body})
try {
 assert.equal((await controller.attempt(post('/admin/auth/google/attempt'))).status,404)
 assert.equal((await payload.count({collection:'users'})).totalDocs,0,'Disposable DB only')
 const ops=await payload.create({collection:'users',data:{email:'ops-fixture@example.invalid',role:'admin',password}})
 const learner=await payload.create({collection:'users',data:{email:'owner-learner@example.invalid',role:'learner',password,googleSubject:ownerSubject}})
 const course=await payload.create({collection:'courses',data:{title:'Published fixture',state:'draft',format:'document'}})
 await payload.create({collection:'lessons',data:{title:'Ready owner fixture',course:course.id,
   body:{root:{type:'root',direction:null,format:'',indent:0,version:1,children:[{type:'paragraph',version:1,children:[{type:'text',version:1,text:'Local test'}]}]}}}})
 await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
 const hidden=await payload.create({collection:'courses',data:{title:'Hidden fixture',state:'draft',format:'document'}})
 await payload.create({collection:'enrollments',data:{course:course.id,user:learner.id}})
 Object.assign(process.env,{RENDER:'true',PAYLOAD_RENDER_STAGING:'1',RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com',
   RENDER_SERVICE_ID:'srv-dc3itaq9lscs73b26tl0',GOOGLE_CLIENT_ID:client,GOOGLE_LEARNER_PILOT:'1',
   GOOGLE_PILOT_TESTERS:learner.email,GOOGLE_PILOT_SESSION_GENERATION:'fixture_learner_generation',
   GOOGLE_ADMIN_PILOT:'0',GOOGLE_ADMIN_PRINCIPAL_ID:String(ops.id),GOOGLE_ADMIN_SESSION_GENERATION:'fixture_admin_generation'})
 const other=await payload.create({collection:'users',data:{email:'unrelated-learner@example.invalid',role:'learner',password,googleSubject:'fixture-other-subject'}})
 const unverified=await payload.create({collection:'users',data:{email:'unverified@example.invalid',role:'learner',password}})
 assert.equal(googleOwnerProvisionSource(),null)
 const source={sourceID:learner.id,expectedEmail:learner.email}
 await assert.rejects(provisionGoogleOwner(payload,{...source,sourceID:ops.id}),/Unverified source/)
 await assert.rejects(provisionGoogleOwner(payload,{...source,sourceID:unverified.id}),/Unverified source/)
 await assert.rejects(provisionGoogleOwner(payload,{...source,sourceID:other.id}),/Source corroboration mismatch/)
 assert.equal((await payload.db.pool.query('SELECT 1 FROM google_admin_owner_binding')).rows.length,0)
 assert.equal((await payload.count({collection:'users'})).totalDocs,4)
 Object.assign(process.env,{GOOGLE_ADMIN_PROVISION_ON_START:'1',GOOGLE_ADMIN_PROVISION_LEARNER_ID:String(learner.id)})
 assert.equal(googleOwnerProvisionSource(),null)
 process.env.GOOGLE_ADMIN_PROVISION_EXPECTED_EMAIL=learner.email
 assert.deepEqual(googleOwnerProvisionSource(),source)
 process.env.RENDER_SERVICE_ID='srv-wrong'
 assert.equal(googleOwnerProvisionSource(),null)
 process.env.RENDER_SERVICE_ID='srv-dc3itaq9lscs73b26tl0'
 process.env.GOOGLE_ADMIN_PILOT='1'
 assert.equal(googleOwnerProvisionSource(),null)
 assert.equal(googleAdminPilot(),null)
 process.env.GOOGLE_ADMIN_PILOT='0'
 const provision=await Promise.all([provisionGoogleOwner(payload,source),provisionGoogleOwner(payload,source)])
 assert.deepEqual(provision.map(x=>x.status).sort(),['created','unchanged'])
 assert.equal(provision[0].principalID,provision[1].principalID)
 const owner=await payload.findByID({collection:'users',id:provision[0].principalID})
 assert.equal(owner.role,'admin')
 assert.notEqual(owner.id,ops.id)
 assert.notEqual(owner.id,learner.id)
 const binding=(await payload.db.pool.query('SELECT * FROM google_admin_owner_binding')).rows
 assert.equal(binding.length,1)
 assert.equal(binding[0].source_learner_id,learner.id)
 assert.equal(binding[0].issuer,issuer)
 assert.equal(binding[0].subject_hash,ownerSubjectDigest(ownerSubject))
 assert.ok(!JSON.stringify(binding).includes(ownerSubject))
 await assert.rejects(payload.db.pool.query('UPDATE google_admin_owner_binding SET source_learner_id=$1',[other.id]),/immutable/)
 await assert.rejects(payload.db.pool.query('DELETE FROM google_admin_owner_binding WHERE slot=1'),/immutable/)
 assert.equal((await payload.db.pool.query('SELECT hash,salt FROM users WHERE id=$1',[owner.id])).rows[0].hash,null)
 assert.equal((await payload.findByID({collection:'users',id:learner.id})).role,'learner')
 await assert.rejects(provisionGoogleOwner(payload,{sourceID:other.id,expectedEmail:other.email}),/Existing binding mismatch/)
 assert.equal((await payload.count({collection:'users'})).totalDocs,5)
 delete process.env.GOOGLE_ADMIN_PROVISION_ON_START
 delete process.env.GOOGLE_ADMIN_PROVISION_LEARNER_ID
 delete process.env.GOOGLE_ADMIN_PROVISION_EXPECTED_EMAIL
 process.env.GOOGLE_ADMIN_PILOT='1'
 assert.equal((await controller.attempt(post('/admin/auth/google/attempt'))).status,503,'Shared ops principal cannot be bound')
 process.env.GOOGLE_ADMIN_PRINCIPAL_ID=String(owner.id)
 const direct=adminStore(payload,googleAdminPilot()!)
 const testSession=await direct.issue(null,ownerSubject)
 assert.ok(testSession)
 await direct.revoke(testSession)
 const legacy=await store(payload,'fixture_learner_generation').issue(learner.id)
 const learnerCookie=googleSessionCookie+'='+legacy
 async function login(sub:string,iss=issuer,csrf='fixture-csrf') {
   const started=await controller.attempt(post('/admin/auth/google/attempt',learnerCookie))
   assert.equal(started.status,200)
   assert.match(started.headers.getSetCookie()[0],/Path=\/admin;.*HttpOnly; SameSite=None/)
   const browser=cookiePart(started,googleAdminAttemptCookie)
   const {nonce}=await started.json()
   claims={aud:client,iss,sub,nonce,email:learner.email,email_verified:true}
   const body=new URLSearchParams({credential:'fixture-provider-token',g_csrf_token:'fixture-csrf'})
   const cb=()=>controller.callback(post('/admin/auth/google/callback',browser+'; g_csrf_token='+csrf,body))
   const result=await cb()
   return {result,cb}
 }
 assert.match((await login('wrong-subject')).result.headers.get('Location')||'',/owner_denied$/)
 assert.match((await login(ownerSubject,'accounts.google.com')).result.headers.get('Location')||'',/owner_denied$/)
 assert.match((await login(ownerSubject,issuer,'wrong')).result.headers.get('Location')||'',/owner_denied$/)
 const {result,cb}=await login(ownerSubject)
 assert.equal(result.headers.get('Location'),origin+'/admin')
 assert.match(result.headers.getSetCookie().find(s=>s.startsWith(googleAdminCookie+'='))||'',/Path=\/admin;.*HttpOnly; SameSite=Lax/)
 const ownerCookie=cookiePart(result,googleAdminCookie)
 const both=learnerCookie+'; '+ownerCookie
 assert.match((await cb()).headers.get('Location')||'',/owner_denied$/)
 assert.equal((await me('/admin/api/users/me',both)).id,owner.id)
 assert.equal((await me('/api/users/me',both)).id,learner.id)
 assert.equal(await me('/api/users/me',ownerCookie),null)
 assert.equal((await me('/admin/api/users/me',learnerCookie)).role,'learner')
 assert.equal(await payload.count({collection:'enrollments'}).then(r=>r.totalDocs),1)
 assert.equal((await (await as('/admin/api/courses',both)).json()).docs.some((r:{id:number})=>r.id===hidden.id),true)
 assert.equal((await (await as('/api/courses',both)).json()).docs.some((r:{id:number})=>r.id===hidden.id),false)

 // Actual Payload upload/serve with the new privileged API prefix; learner URL still matches the private old endpoint.
 const multipart=new FormData()
 multipart.set('_payload',JSON.stringify({course:course.id}))
 multipart.set('file',minimalPDF(),'owner-proof.pdf')
 const upload=await as('/admin/api/media',both,'POST',multipart)
 assert.equal(upload.status,201,await upload.clone().text())
 const media=(await upload.json()).doc
 assert.match(media.url,/\/admin\/api\/media\/file\/owner-proof.pdf$/)
 const learnerFile=protectedPdfHref(media,course.id)
 assert.equal(learnerFile,'/api/media/file/owner-proof.pdf')
 assert.equal((await as(learnerFile,both)).status,200)
 assert.notEqual((await as(learnerFile,ownerCookie)).status,200,'Admin cookie is ignored on legacy URL')
 assert.equal((await as('/admin'+learnerFile,both)).status,200)

 const native=await handleEndpoints({config,request:request('/admin/api/users/login',{
   method:'POST',headers:{origin,'Content-Type':'application/json'},
   body:JSON.stringify({email:ops.email,password}),
 })})
 assert.equal(native.status,200)
 const old=cookiePart(native,payload.config.cookiePrefix+'-token')
 assert.ok(old)
 assert.equal((await me('/admin/api/users/me',old)).id,ops.id)
 const nativeLogout=await as('/admin/api/users/logout',old,'POST')
 assert.equal(nativeLogout.status,200)
 assert.equal(await me('/admin/api/users/me',old),null)

 const exit=await controller.logout(post('/admin/auth/google/logout',both))
 assert.equal(exit.status,204)
 assert.match(exit.headers.getSetCookie()[0],/Path=\/admin; Max-Age=0/)
 assert.equal((await me('/api/users/me',learnerCookie)).id,learner.id)
 assert.equal((await me('/admin/api/users/me',both)).id,learner.id)
 const reopened=cookiePart((await login(ownerSubject)).result,googleAdminCookie)
 process.env.GOOGLE_ADMIN_PILOT='0'
 assert.equal(await me('/admin/api/users/me',reopened),null)
 process.env.GOOGLE_ADMIN_PILOT='1'
 process.env.GOOGLE_ADMIN_SESSION_GENERATION='fixture_admin_generation_rotated'
 assert.equal(await me('/admin/api/users/me',reopened),null)
 assert.equal((await me('/api/users/me',learnerCookie)).id,learner.id)
 assert.equal((await payload.count({collection:'users'})).totalDocs,5)
 if (process.env.OWNER_ADMIN_CHROMIUM_PROOF === '1') {
   process.env.GOOGLE_ADMIN_SESSION_GENERATION='fixture_admin_browser_generation'
   assert.ok(googleAdminPilot())
   await proveWithChromium({payload,settings:googleAdminPilot()!,learnerCookie,learnerID:learner.id,ownerSubject,rest:as})
 }
 console.log('PASS real PostgreSQL and Payload owner/admin policy, ACL, update context, PDF, both logout paths and rollback')
} finally {
 const pool=payload.db.pool
 await payload.destroy()
 await pool.end()
}
