import type {Endpoint,PayloadRequest} from 'payload'
import {enabledAdmin} from '../../cms/admin.ts'
import {sameOrigin,jsonBody,privateHeaders,errorResponse} from '../../waitlist/service.ts'
import {WaitlistError} from '../../waitlist/policy.ts'
import {admit} from '../../waitlist/rate.ts'
import {normalizedEmailOrigin} from '../policy.ts'
import {masaDryRun,masaOperate} from './operations.ts'

export async function handleMasaGate(req:PayloadRequest) {
 try {
  if(!req.user)throw new WaitlistError(401,'authentication_required')
  if(!enabledAdmin(req))throw new WaitlistError(403,'forbidden')
  const origin=normalizedEmailOrigin(process.env.SERVER_URL)
  if(!origin)throw new WaitlistError(403,'origin_required')
  // Both read and write endpoints require same-origin fetch; no cross-origin counts.
  if(req.method==='GET') {
   if(req.headers.get('sec-fetch-site')!=='same-origin' || (req.headers.has('origin') && req.headers.get('origin')!==origin))throw new WaitlistError(403,'origin_required')
  } else sameOrigin(req,origin)
  const cohort=Number(req.routeParams?.id)
  if(!Number.isSafeInteger(cohort)||cohort<1)throw new WaitlistError(422,'invalid_input')
  if(!await admit(req.payload.db.pool,String(req.user.id),60,'admin',60))throw new WaitlistError(429,'rate_limited')
  const data=req.method==='GET'?await masaDryRun(req.payload.db.pool,cohort):await masaOperate(req.payload.db.pool,cohort,Number(req.user.id),await jsonBody(req))
  return Response.json(data,{headers:privateHeaders})
 } catch(error) {return errorResponse(error)}
}
export const masaGateEndpoints:Endpoint[]=(['get','post'] as const).map(method=>({path:'/masa-email-gate/:id',method,handler:handleMasaGate}))
