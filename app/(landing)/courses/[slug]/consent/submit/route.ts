import {redeemFullDiscountCoupon} from '../../../../../../landing/redeem'
import {cookies} from 'next/headers'
import {screeningCookie} from '../../../../../../offering/screening'
import {getPayload} from 'payload'
import config from '@payload-config'
import {sameOrigin,validCsrf,boundedConsentForm} from '../../../../../../offering/request'
import {parseConsentForm} from '../../../../../../landing/consent-parse'
import {createCheckoutIntent} from '../../../../../../offering/store'
import {clientIpFromHeaders} from '../../../../../../landing/coupon-rate'
export async function POST(request:Request,{params}:{params:Promise<{slug:string}>}) {
 const {slug}=await params,secret=process.env.PAYLOAD_SECRET||'',origin=process.env.SERVER_URL||process.env.NEXT_PUBLIC_SERVER_URL||''
 const back=()=>new Response(null,{status:303,headers:{Location:`/courses/${encodeURIComponent(slug)}/consent`,'Cache-Control':'no-store'}})
 if (!sameOrigin(request,origin)||!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return new Response(null,{status:403})
 // Read a bounded byte stream instead of trusting Content-Length or allocating an arbitrary form.
 const reader=request.body?.getReader();if (!reader) return new Response(null,{status:400})
 const chunks:Uint8Array[]=[];let size=0
 for (;;) {const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return new Response(null,{status:413})}chunks.push(value)}
 const form=new FormData()
 for(const [k,v] of new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) form.append(k,v)
 if (!boundedConsentForm(form)||!validCsrf(form.get('csrf'),slug,secret)) return new Response(null,{status:403})
 const parsed=parseConsentForm(form)
 if(!parsed.ok)return back()
 const payload=await getPayload({config})
 const screeningPass=(await cookies()).get(screeningCookie(slug))?.value
 if(parsed.value.scholarshipCode) {
  const result=await redeemFullDiscountCoupon({...parsed.value,scholarshipCode:parsed.value.scholarshipCode},request.headers,payload.db.pool,undefined,undefined,{slug,revision:String(form.get('consentRevision')||''),screeningPass})
  return result.ok?new Response(null,{status:303,headers:{Location:result.welcomeUrl,'Cache-Control':'no-store'}}):back()
 }
 const result=await createCheckoutIntent(payload.db.pool,{slug,fields:parsed.value,revision:String(form.get('consentRevision')||''),ip:clientIpFromHeaders(request.headers),screeningPass:(await cookies()).get(screeningCookie(slug))?.value})
 return result.ok?new Response(null,{status:303,headers:{Location:result.url,'Cache-Control':'no-store'}}):back()
}
