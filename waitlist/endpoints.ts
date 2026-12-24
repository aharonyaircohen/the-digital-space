import type {Endpoint, PayloadRequest} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
import {WaitlistError} from './policy.ts'
import {idSchema} from './schema.ts'
import {admit} from './rate.ts'
import {jsonBody, sameOrigin, errorResponse, privateHeaders} from './service.ts'
import {entries, summary, exportCsv, setMode, setStatus, saveConfiguration, createCohort, settings, parseFilters} from './postgres.ts'
function endpoint(path: string, method: 'get'|'post', action: (req: PayloadRequest, actor: number) => Promise<Response>): Endpoint {
  return {path:'/waitlist'+path,method,handler:async req=> {
    try {
      if (!enabledAdmin(req)) throw new WaitlistError(403,'admin_required')
      if (method==='post') sameOrigin(req,process.env.WAITLIST_ORIGIN || process.env.SERVER_URL)
      const actor=Number(req.user!.id)
      if (!await admit(req.payload.db.pool,String(actor),60,'admin')) throw new WaitlistError(429,'rate_limited')
      return await action(req,actor)
    } catch (error) {return errorResponse(error)}
  }}
}
const courseId=(req: PayloadRequest)=>idSchema.parse(req.routeParams?.id)
const filters=(req: PayloadRequest)=>parseFilters(new URL(req.url!).searchParams)
const result=(data: unknown)=>Response.json(data,{headers:privateHeaders})
export const waitlistEndpoints: Endpoint[]=[
  endpoint('/summary','get',async req=>result(await summary(req.payload.db.pool,filters(req)))),
  endpoint('/entries','get',async req=>result(await entries(req.payload.db.pool,filters(req)))),
  endpoint('/export','get',async (req,actor)=>new Response(await exportCsv(req.payload.db.pool,filters(req),actor),{headers:{...privateHeaders,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="course-waitlist.csv"'}})),
  endpoint('/courses/:id/settings','get',async req=>result(await settings(req.payload.db.pool,courseId(req)))),
  endpoint('/courses/:id/configuration','post',async (req,actor)=>result(await saveConfiguration(req.payload.db.pool,courseId(req),actor,await jsonBody(req)))),
  endpoint('/courses/:id/cohorts','post',async (req,actor)=>result(await createCohort(req.payload.db.pool,courseId(req),actor,await jsonBody(req)))),
  endpoint('/courses/:id/mode','post',async (req,actor)=>result(await setMode(req.payload.db.pool,courseId(req),actor,await jsonBody(req)))),
  endpoint('/entries/:id/status','post',async (req,actor)=>result(await setStatus(req.payload.db.pool,idSchema.parse(req.routeParams?.id),actor,await jsonBody(req)))),
]
