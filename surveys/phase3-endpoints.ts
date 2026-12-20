import {APIError, type Endpoint, type PayloadRequest} from 'payload'
import {submitPlacement, readPlacement, readPlacements} from './runtime'
import {forkRevision} from './fork'
import {reportFilter,reportPage,exportResponses} from './report'
const headers={'Cache-Control':'no-store'}
const forbidden=()=>new APIError('Forbidden',403)
function id(value: unknown) {const n=Number(value);if(!Number.isSafeInteger(n)||n<1) throw new APIError('Invalid id',400);return n}
async function body(req: PayloadRequest) {
  const url=new URL(req.url!)
  const origin=req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if(req.headers.get('origin')!==origin) throw forbidden()
  if(!req.headers.get('content-type')?.startsWith('application/json')||!req.body) throw new APIError('Invalid body',400)
  const reader=req.body.getReader(), chunks=[];let size=0
  for (;;) {const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>256*1024){await reader.cancel();throw new APIError('Invalid body',400)}chunks.push(chunk.value)}
  try {const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!result || typeof result!=='object' || Array.isArray(result))throw new Error('Invalid body');return result} catch {throw new APIError('Invalid body',400)}
}
export const phase3Endpoints: Endpoint[]=[
  {path:'/survey-placement-list',method:'get',handler:async req=>{
    if(!req.user)throw forbidden()
    const params=new URL(req.url!).searchParams
    return Response.json(await readPlacements(req.payload.db.pool,req.user.id,id(params.get('course')),params.has('lesson')?id(params.get('lesson')):undefined),{headers})
  }},
  {path:'/survey-placement',method:'get',handler:async req=>{
    if(!req.user)throw forbidden()
    const params=new URL(req.url!).searchParams
    const result=await readPlacement(req.payload.db.pool,req.user.id,{assignment:id(params.get('assignment'))})
    if(!result)throw forbidden()
    return Response.json(result,{headers})
  }},
  {path:'/survey-placement-submit',method:'post',handler:async req=>{
    if(!req.user)throw forbidden()
    const data=await body(req)
    const outcome=await submitPlacement(req.payload.db.pool,req.user.id,id(data.assignment),{version:data.version,skip:data.skip===true,answers:data.answers})
    if(outcome==='forbidden')throw forbidden()
    if(outcome==='invalid')throw new APIError('Invalid answers',400)
    return Response.json({outcome},{status:outcome==='stale'?409:200,headers})
  }},
  {path:'/survey-revision-fork',method:'post',handler:async req=>{
    if(!req.user)throw forbidden()
    const data=await body(req)
    const draft=await forkRevision(req.payload.db.pool,req.user.id,id(data.revision))
    if(!draft)throw forbidden()
    return Response.json({id:draft},{headers})
  }},
  {path:'/survey-responses-report',method:'get',handler:async req=>{
    if(!req.user)throw forbidden()
    const params=new URL(req.url!).searchParams,filter=reportFilter(params)
    if(params.get('export')==='csv') return new Response(await exportResponses(req.payload.db.pool,req.user.id,filter),{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="survey-responses.csv"','X-Export-Response-Limit':'10000'}})
    const cursor=params.has('cursor')?id(params.get('cursor')):0
    return Response.json(await reportPage(req.payload.db.pool,req.user.id,filter,cursor),{headers})
  }},
]
