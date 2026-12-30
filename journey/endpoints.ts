import {store} from '../auth/google-store.ts'
import {opaque} from '../auth/google-tokens.ts'
import type {Endpoint} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {sameOrigin,jsonBody,privateHeaders,errorResponse} from '../waitlist/service.ts'
import {WaitlistError} from '../waitlist/policy.ts'
import {admit} from '../waitlist/rate.ts'
import {journeyCaptures,captureJourneyEmails,journeyCaptureDirectory,syntheticEmail} from './capture.ts'
import {invitedMasaIdentity} from './invitation.ts'
import {masaConsentPath} from './policy.ts'
export const journeyEndpoints:Endpoint[]=[{path:'/masa-journey',method:'get',handler:async req=>{
 try{
  if(!enabledAdmin(req))throw new WaitlistError(403,'admin_required')
  return Response.json({enabled:!!journeyCaptureDirectory(),captures:await journeyCaptures()},{headers:privateHeaders})
 }catch(error){return errorResponse(error)}
}},{path:'/masa-journey',method:'post',handler:async req=>{
 try{
  if(!enabledAdmin(req))throw new WaitlistError(403,'admin_required')
  sameOrigin(req,process.env.SERVER_URL)
  if(!journeyCaptureDirectory())throw new WaitlistError(403,'staging_capture_required')
  if(!await admit(req.payload.db.pool,String(req.user!.id),30,'admin',60))throw new WaitlistError(429,'rate_limited')
  const body=await jsonBody(req) as Record<string,unknown>
  const {rows:[course]}=await req.payload.db.pool.query("SELECT id FROM courses WHERE slug='masa-banishima'")
  if(!course)throw new WaitlistError(422,'course_required')
  if(body.action==='capture')return Response.json({opening:await captureJourneyEmails(req.payload.db.pool,course.id,'opening'),confirmation:await captureJourneyEmails(req.payload.db.pool,course.id,'confirmation')},{headers:privateHeaders})
  if(body.action!=='account'||typeof body.email!=='string'||!syntheticEmail(body.email))throw new WaitlistError(422,'invalid_input')
  if(!await invitedMasaIdentity(req.payload.db.pool,{email:body.email,email_verified:true},masaConsentPath))throw new WaitlistError(403,'invitation_required')
  // Admin attests synthetic ownership; no public signup, no role or entitlement input.
  const existing=await req.payload.find({collection:'users',where:{email:{equals:body.email}},limit:1,overrideAccess:true})
  if(existing.docs.length)throw new WaitlistError(409,'account_exists')
  const ticket=opaque()
  await store(req.payload).createAttempt(ticket,ticket,body.email,null)
  return Response.json({login:'/auth/masa-test?ticket='+encodeURIComponent(ticket)},{headers:privateHeaders})
 }catch(error){return errorResponse(error)}
}}]
