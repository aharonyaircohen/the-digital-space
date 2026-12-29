import {masaSlug,masaCopy} from './masa-copy.ts'
import {z} from 'zod'
import type {Pool} from '../database/transaction.ts'
import {admit, admitContact, clientIP} from './rate.ts'
import {requireActivation, WaitlistError} from './policy.ts'
import {parseCourseSubmission, waitlistFormProfile} from './course-profile.ts'
import {chronicDehydrationCopy} from '../site/chronic-dehydration-draft-copy.ts'
import {emphasisHtml} from '../shared/emphasis.ts'
import {submit, publicCourse} from './postgres.ts'
export const privateHeaders = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
export function sameOrigin(request: Pick<Request,'headers'>, origin = process.env.WAITLIST_ORIGIN) {
  const value=request.headers.get('origin')
  if (!origin || value!==origin || request.headers.get('sec-fetch-site')!=='same-origin') throw new WaitlistError(403,'origin_required')
}
export async function boundedBody(request: {headers: Headers; body?: Request['body']}) {
  const length=request.headers.get('content-length')
  if (length && (!/^\d+$/.test(length)||Number(length)>8192)) throw new WaitlistError(413,'body_too_large')
  const reader=request.body?.getReader()
  if (!reader) throw new WaitlistError(422,'invalid_input')
  const chunks: Uint8Array[]=[]
  let size=0
  try {
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      size+=value.length
      if (size>8192) {await reader.cancel();throw new WaitlistError(413,'body_too_large')}
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  try {return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))} catch {throw new WaitlistError(422,'invalid_input')}
}
export function parseJSON(body: string): unknown {
  // JSON.parse alone silently accepts repeated keys. These request objects are
  // flat; tokenizing strings avoids treating escaped quotes in values as keys.
  const tokens=body.match(/"(?:\\.|[^"\\])*"|[{}\[\]:,]|[^\s{}\[\]:,]+/g) ?? []
  let depth=0
  const keys=new Set<string>()
  for(let i=0;i<tokens.length;i++) {
    const token=tokens[i]
    if(token==='{'||token==='[')depth++
    else if(token==='}'||token===']')depth--
    else if(depth===1&&token.startsWith('"')&&tokens[i+1]===':') {
      const key=JSON.parse(token) as string
      if(keys.has(key))throw new WaitlistError(422,'repeated_field')
      keys.add(key)
    }
  }
  try {return JSON.parse(body)} catch {throw new WaitlistError(422,'invalid_input')}
}
export async function jsonBody(request: {headers: Headers; body?: Request['body']}) {
  if (request.headers.get('content-type')?.split(';')[0]!=='application/json') throw new WaitlistError(415,'unsupported_content_type')
  try {return parseJSON(await boundedBody(request)) as unknown} catch (error) {if (error instanceof WaitlistError) throw error;throw new WaitlistError(422,'invalid_input')}
}
export function errorResponse(error: unknown) {
  const status=error instanceof WaitlistError?error.status:error instanceof z.ZodError?422:503
  const code=error instanceof WaitlistError?error.code:status===422?'invalid_input':'temporarily_unavailable'
  return Response.json({ok:false,error:code},{status,headers:{...privateHeaders,...(status===429?{'Retry-After':'900'}:{})}})
}
export async function handleSubmit(request: Request, poolSource: Pool | (() => Promise<Pool>), slug: string) {
  const json=request.headers.get('accept')?.includes('application/json')===true
  try {
    requireActivation()
    sameOrigin(request)
    const ip = clientIP(request.headers)
    if (ip === null) throw new WaitlistError(503,'waitlist_unavailable')
    // Defer HTTP-route Payload initialization until request identity is resolved.
    const pool = typeof poolSource === 'function' ? await poolSource() : poolSource
    if (!await admit(pool,ip,5)) throw new WaitlistError(429,'rate_limited')
    const type=request.headers.get('content-type')?.split(';')[0]
    const body=await boundedBody(request)
    let raw: unknown
    if (type==='application/json') {
      try {raw=parseJSON(body)} catch {throw new WaitlistError(422,'invalid_input')}
    } else if (type==='application/x-www-form-urlencoded') {
      const fields: Record<string,string>={}
      for (const [k,v] of new URLSearchParams(body)) {if (Object.hasOwn(fields,k)) throw new WaitlistError(422,'repeated_field');fields[k]=v}
      raw=fields
    } else throw new WaitlistError(415,'unsupported_content_type')
    const input=parseCourseSubmission(slug, raw)
    // Honeypot uses the same public-state gate and confirmation, with no writes.
    if (input.honeypot) {
      const course=await publicCourse(pool,slug,input.cohortKey)
      if (!course) throw new WaitlistError(404,'course_unavailable')
      if (course.mode!=='waitlist') throw new WaitlistError(409,'mode_changed')
    } else if (await admitContact(pool,[input.email,input.phone].filter((v):v is string=>!!v))) {
      let origin: string | null=null
      try {origin=new URL(request.headers.get('referer')||'').origin;if (origin.length>255) origin=null} catch {}
      await submit(pool,slug,input,origin)
    } else {
      const course=await publicCourse(pool,slug,input.cohortKey)
      if (!course) throw new WaitlistError(404,'course_unavailable')
      if (course.mode!=='waitlist') throw new WaitlistError(409,'mode_changed')
    }
    if (json) return Response.json({ok:true},{headers:privateHeaders})
    // A rendered POST result cannot be forged by navigating to ?sent=1.
    if (waitlistFormProfile(slug)) return new Response('<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><main role="status">' + emphasisHtml(slug === masaSlug ? ((await publicCourse(pool,slug,input.cohortKey))?.config.confirmation_message ?? masaCopy.confirmation) : chronicDehydrationCopy['waitlist.confirmation'], 'font-weight:600') + '</main></html>', {headers: {...privateHeaders, 'Content-Type': 'text/html; charset=utf-8'}})
    const url='/courses/'+encodeURIComponent(slug)+'/waitlist?sent=1'+(input.cohortKey?'&cohort='+encodeURIComponent(input.cohortKey):'')+'#waitlist-card'
    return new Response(null,{status:303,headers:{...privateHeaders,Location:url}})
  } catch (error) {return errorResponse(error)}
}
