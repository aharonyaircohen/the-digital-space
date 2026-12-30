import {restoreMasaJourney} from '../journey/restore.ts'
import {openMasaJourney} from '../journey/open.ts'
import type {Endpoint,PayloadRequest} from 'payload'
import {z} from 'zod'
import {enabledAdmin} from '../cms/admin.ts'
import {jsonBody,sameOrigin,errorResponse,privateHeaders} from '../waitlist/service.ts'
import {csrfToken,validCsrf} from '../offering/request.ts'
import {execute,workspace,preview,prepareBatch,approveBatch,batchPreview} from './store.ts'
import {dispatchBatch,reconcileDelivery} from './dispatch.ts'
import {claimCheckout,reconcileCheckout,verifiedLearner} from './checkout.ts'
import {fail,requireFeature} from './policy.ts'
const id=z.coerce.number().int().positive(),uuid=z.string().uuid(),revision=z.number().int().nonnegative()
const base=z.object({commandId:uuid,expectedRevision:revision})
const executeSchema=base.extend({action:z.enum(['save','confirm','cancel','public']),cohortId:id.nullable().optional(),priority:z.boolean().optional(),capacity:id.nullable().optional(),recommendedMinimum:id.nullable().optional()}).strict()
const course=(req:PayloadRequest)=>id.parse(req.routeParams?.id)
const result=(data:unknown)=>Response.json(data,{headers:privateHeaders})
function maskedPreview(p:Awaited<ReturnType<typeof preview>>) {return {...p,snapshot:{...p.snapshot,recipients:p.snapshot.recipients.map(r=>({id:r.id,email:r.email_normalized.slice(0,2)+'***@'+r.email_normalized.split('@')[1]}))}}}
export function requireMutation(req:Pick<PayloadRequest,'headers'>,courseId:number,csrf:unknown) {
 sameOrigin(req,process.env.WAITLIST_ORIGIN||process.env.SERVER_URL)
 if(!validCsrf(csrf,'conversion:'+courseId,process.env.PAYLOAD_SECRET||''))fail('csrf_required',403)
}
function endpoint(path:string,method:'get'|'post',action:(req:PayloadRequest,actor:number,body:Record<string,unknown>)=>Promise<unknown>):Endpoint {
 return {path:'/waitlist-conversion/courses/:id'+path,method,handler:async req=>{
  try {
   if(!enabledAdmin(req))fail('admin_required',403)
   requireFeature()
   let body:Record<string,unknown>={}
   if(method==='post') {
    body=z.record(z.string(),z.unknown()).parse(await jsonBody(req))
    requireMutation(req,course(req),body.csrf);body={...body};delete body.csrf
   }
   return result(await action(req,Number(req.user!.id),body))
  }catch(error){return errorResponse(error)}
 }}
}
export const conversionEndpoints:Endpoint[]=[
 endpoint('','get',async req=>({...await workspace(req.payload.db.pool,course(req)),csrf:csrfToken('conversion:'+course(req),process.env.PAYLOAD_SECRET||'')})),
 endpoint('/journey-open','post',(req,actor,body)=>{return openMasaJourney(req.payload.db.pool,actor,course(req),z.object({commandId:uuid,expectedRevision:revision,cohortId:id,startsAt:z.string().datetime({offset:true}),endsAt:z.string().datetime({offset:true}),publishReviewedCourse:z.boolean().optional()}).strict().parse(body))}),
 endpoint('/journey-restore','post',(req,actor,body)=>restoreMasaJourney(req.payload.db.pool,actor,course(req),base.strict().parse(body))),
 endpoint('/command','post',(req,actor,body)=>execute(req.payload.db.pool,course(req),actor,executeSchema.parse(body))),
 endpoint('/preview','get',req=>{
  const p=new URL(req.url!).searchParams
  return preview(req.payload.db.pool,course(req),z.enum(['opening','reminder']).parse(p.get('kind')),z.coerce.number().int().nonnegative().parse(p.get('after')||0)).then(maskedPreview)
 }),
 endpoint('/recipients','get',async req=>{const params=new URL(req.url!).searchParams;const {rows}=await req.payload.db.pool.query("SELECT r.id,r.status,r.attempts,r.reason,concat(left(r.email,2),'***@',split_part(r.email,'@',2)) AS email FROM conversion_recipients r JOIN conversion_dispatches d ON d.id=r.batch_id JOIN registration_offerings o ON o.id=d.offering_id WHERE o.course_id=$1 AND d.id=$2 AND r.id>$3 ORDER BY r.id LIMIT 200",[course(req),id.parse(params.get('batch')),z.coerce.number().int().nonnegative().parse(params.get('after')||0)]);return {recipients:rows,next:rows.length===200?rows[199].id:null}}),
 endpoint('/batch','get',req=>batchPreview(req.payload.db.pool,course(req),id.parse(new URL(req.url!).searchParams.get('batch'))).then(maskedPreview)),
 endpoint('/prepare','post',(req,actor,body)=>prepareBatch(req.payload.db.pool,course(req),actor,z.object({commandId:uuid,kind:z.enum(['opening','reminder']),digest:z.string().length(64),after:z.number().int().nonnegative()}).strict().parse(body))),
 endpoint('/approve','post',(req,actor,body)=>approveBatch(req.payload.db.pool,course(req),actor,z.object({commandId:uuid,batchId:id,digest:z.string().length(64),expectedRevision:revision,acknowledgment:z.string(),commitAtExpiry:z.boolean()}).strict().parse(body))),
 endpoint('/dispatch','post',(req,actor,body)=>dispatchBatch(req.payload.db.pool,course(req),id.parse(body.batchId),actor)),
 endpoint('/delivery-reconcile','post',(req,actor,body)=>reconcileDelivery(req.payload.db.pool,course(req),actor,z.object({recipientId:id,provenNotDelivered:z.boolean(),reauthorize:z.boolean(),evidenceReference:z.string().min(1).max(200)}).strict().parse(body))),
 endpoint('/reconcile','post',(req,actor,body)=>reconcileCheckout(req.payload.db.pool,course(req),actor,z.object({checkoutId:uuid,provenCannotSettle:z.boolean(),evidenceReference:z.string().min(1).max(200)}).strict().parse(body))),
 {path:'/waitlist-conversion/courses/:id/access',method:'get',handler:async req=>{
  try {requireFeature();await verifiedLearner(req.payload.db.pool,req.user);return result({csrf:csrfToken('conversion:'+course(req),process.env.PAYLOAD_SECRET||'')})}catch(error){return errorResponse(error)}
 }},
 {path:'/waitlist-conversion/courses/:id/checkout',method:'post',handler:async req=>{
  try {
   requireFeature()
   const body=z.object({csrf:z.string(),requestId:uuid,payload:z.record(z.string(),z.unknown())}).strict().parse(await jsonBody(req))
   requireMutation(req,course(req),body.csrf)
   return result(await claimCheckout(req.payload.db.pool,course(req),req.user,body))
  }catch(error){return errorResponse(error)}
 }},
]
