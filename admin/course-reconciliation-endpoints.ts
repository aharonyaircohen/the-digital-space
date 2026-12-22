import {syncCourseId} from './course-reconciliation-validation.ts'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {JWTAuthentication,type Endpoint,type PayloadRequest} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {WaitlistError} from '../waitlist/policy.ts'
import {admit} from '../waitlist/rate.ts'
import {jsonBody,sameOrigin,privateHeaders} from '../waitlist/service.ts'
import {syncInput,syncMessages,type SyncCode} from '../offering/admin-sync-contract.ts'
import {reconciliationStatus,syncCourseWaitlist} from '../offering/admin-sync.ts'

function trustedOrigin() {
  const value=process.env.SERVER_URL
  try {
    const url=new URL(value||'')
    if (url.origin!==value || url.username || url.password || !['https:','http:'].includes(url.protocol)) return undefined
    if (url.protocol==='http:' && !(process.env.APP_ENV==='local'&&url.hostname==='127.0.0.1')) return undefined
    if (process.env.WAITLIST_ORIGIN!==value) return undefined
    return value
  } catch {return undefined}
}
export async function handleCourseReconciliation(req:PayloadRequest,method:'get'|'post') {
  const requestId=randomUUID()
  try {
    // Payload has resolved the session before invoking a custom endpoint.
    if (!req.user) {
      // The global password strategy intentionally suppresses disabled sessions.
      // Reuse Payload verification only to classify denial; never restore that user.
      const denied=await JWTAuthentication({headers:req.headers,payload:req.payload,req})
      if (denied.user?.disabled) throw new WaitlistError(403,'forbidden')
      throw new WaitlistError(401,'authentication_required')
    }
    if (!enabledAdmin(req)) throw new WaitlistError(403,'forbidden')
    if (req.method?.toLowerCase()!==method) throw new WaitlistError(405,'method_not_allowed')
    if (method==='post') {
      const origin=trustedOrigin()
      if (!origin) throw new WaitlistError(403,'origin_required')
      sameOrigin(req,origin)
    }
    const id=syncCourseId(req.routeParams?.id)
    const actor=syncCourseId(String(req.user.id))
    if (!await admit(req.payload.db.pool,String(actor),60,'admin',60)) throw new WaitlistError(429,'rate_limited')
    const data=method==='get'
      ? await reconciliationStatus(req.payload.db.pool,id)
      : await syncCourseWaitlist(req.payload.db.pool,id,actor,syncInput.parse(await jsonBody(req)),requestId)
    return Response.json(data,{headers:{...privateHeaders,'X-Request-ID':requestId}})
  } catch (error) {
    let status=error instanceof WaitlistError?error.status:error instanceof z.ZodError?400:503
    let code:SyncCode=error instanceof WaitlistError&&Object.hasOwn(syncMessages,error.code)?error.code as SyncCode:status===400?'invalid_input':'temporarily_unavailable'
    // Flat-body parser failures are malformed input at this Admin boundary.
    if (error instanceof WaitlistError&&error.status===422) {status=400;code='invalid_input'}
    console.info('[admin-course-reconciliation]',JSON.stringify({requestId,code,status}))
    return Response.json({ok:false,code,message:syncMessages[code],requestId},{status,headers:{...privateHeaders,'X-Request-ID':requestId,...(status===429?{'Retry-After':'60'}:{})}})
  }
}
export const courseReconciliationEndpoints:Endpoint[]=[
  ...(['get','post'] as const).map(method=>({
    path:'/course-reconciliation/:id',method,handler:(req:PayloadRequest)=>handleCourseReconciliation(req,method),
  })),
  ...(['put','patch','delete','head','options'] as const).map(method=>({
    path:'/course-reconciliation/:id',method,handler:(req:PayloadRequest)=>handleCourseReconciliation(req,'get'),
  })),
]
