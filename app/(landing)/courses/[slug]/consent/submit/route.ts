import {isPaidCoupon} from '../../../../../../landing/paid-coupon'
import {conversionConsent} from '../../../../../../conversion/public-checkout'
import {readOffering} from '../../../../../../offering/store'
import {createHash} from 'node:crypto'
import {redeemFullDiscountCoupon} from '../../../../../../landing/redeem'
import {cookies} from 'next/headers'
import {screeningCookie} from '../../../../../../offering/screening'
import {getPayload} from 'payload'
import config from '@payload-config'
import {sameOrigin,validCsrf,boundedConsentForm} from '../../../../../../offering/request'
import {parseConsentForm} from '../../../../../../landing/consent-parse'
import {createCheckoutIntent} from '../../../../../../offering/store'
import {digest} from '../../../../../../offering/store'
import {createGrowMakeIntent} from '../../../../../../offering/grow-make'
import {readGrowMakeConfig} from '../../../../../../offering/grow-make-config'
import {clientIpFromHeaders} from '../../../../../../landing/coupon-rate'
export const maxDuration = 60
export async function POST(request:Request,{params}:{params:Promise<{slug:string}>}) {
 const {slug}=await params,secret=process.env.PAYLOAD_SECRET||'',origin=process.env.SERVER_URL||process.env.NEXT_PUBLIC_SERVER_URL||''
 const back=(couponError=false)=>new Response(null,{status:303,headers:{Location:`/courses/${encodeURIComponent(slug)}/consent${couponError?'?coupon=unavailable':''}`,'Cache-Control':'no-store'}})
 if (!sameOrigin(request,origin)||!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return new Response(null,{status:403})
 // Read a bounded byte stream instead of trusting Content-Length or allocating an arbitrary form.
 const reader=request.body?.getReader();if (!reader) return new Response(null,{status:400})
 const chunks:Uint8Array[]=[];let size=0
 for (;;) {const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return new Response(null,{status:413})}chunks.push(value)}
 const form=new FormData()
 for(const [k,v] of new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) form.append(k,v)
 if (!boundedConsentForm(form)||!validCsrf(form.get('csrf'),slug,secret)) return new Response(null,{status:403})
 const parsed=parseConsentForm(form)
 if(!parsed.ok)return back(!!form.get('scholarshipCode'))
 const payload=await getPayload({config})
 const screeningPass=(await cookies()).get(screeningCookie(slug))?.value
 if((await readOffering(payload.db.pool,slug))?.conversion){
  try {const {user}=await payload.auth({headers:request.headers});const result=await conversionConsent(payload.db.pool,user,{slug,fields:parsed.value,revision:String(form.get('consentRevision')||''),screeningPass,requestId:((h:string)=>h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32))(createHash('sha256').update(slug+':'+String(form.get('csrf'))).digest('hex')),headers:request.headers});return new Response(null,{status:303,headers:{Location:result.url,'Cache-Control':'no-store'}})}catch{return back(!!parsed.value.scholarshipCode)}
 }
 if(parsed.value.scholarshipCode && !await isPaidCoupon(payload.db.pool,slug,parsed.value.scholarshipCode)) {
  const result=await redeemFullDiscountCoupon({...parsed.value,scholarshipCode:parsed.value.scholarshipCode},request.headers,payload.db.pool,undefined,undefined,{slug,revision:String(form.get('consentRevision')||''),screeningPass})
  return result.ok?new Response(null,{status:303,headers:{Location:result.welcomeUrl,'Cache-Control':'no-store'}}):back(!!parsed.value.scholarshipCode)
 }
 const input={slug,fields:parsed.value,revision:String(form.get('consentRevision')||''),ip:clientIpFromHeaders(request.headers),screeningPass}
 let make:ReturnType<typeof readGrowMakeConfig>
 try {make=readGrowMakeConfig()} catch {return back(!!parsed.value.scholarshipCode)}
 if(make){
  if(!make.creationEnabled)return back(!!parsed.value.scholarshipCode)
  try {
   const {user}=await payload.auth({headers:request.headers})
   if(!user||user.role!=='learner'||user.disabled||user.email.toLowerCase()!==input.fields.email)return back(!!parsed.value.scholarshipCode)
   const created=await createGrowMakeIntent(payload.db.pool,{...input,idempotencyKey:digest(slug+':'+String(user.id)+':'+String(form.get('csrf'))),learnerId:user.id})
   return created.ok?new Response(null,{status:303,headers:{Location:created.url,'Cache-Control':'no-store'}}):back(!!parsed.value.scholarshipCode)
  } catch {return back(!!parsed.value.scholarshipCode)}
 }
 const result=await createCheckoutIntent(payload.db.pool,input)
 return result.ok?new Response(null,{status:303,headers:{Location:result.url,'Cache-Control':'no-store'}}):back(!!parsed.value.scholarshipCode)
}
