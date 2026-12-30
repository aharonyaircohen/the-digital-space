import {sameOrigin,validCsrf} from '../offering/request.ts'
import {requirePaymentSimulation} from './config.ts'
/** Bounded forms; capability and CSRF are checked before Payload/database access. */
export async function simulationForm(request:Request,scope:string) {
 requirePaymentSimulation()
 if(!sameOrigin(request,process.env.SERVER_URL||process.env.NEXT_PUBLIC_SERVER_URL||'') ||
  !request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))throw new Error('forbidden')
 const reader=request.body?.getReader();if(!reader)throw new Error('invalid_form')
 const chunks:Uint8Array[]=[];let size=0
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();throw new Error('invalid_form')}chunks.push(value)}
 const form=new FormData()
 for(const [k,v]of new URLSearchParams(Buffer.concat(chunks).toString('utf8'))){if(form.has(k)||v.length>2048)throw new Error('invalid_form');form.set(k,v)}
 if(!validCsrf(form.get('csrf'),scope,process.env.PAYLOAD_SECRET||''))throw new Error('forbidden')
 return form
}
export function simulationRedirect(url:string) {
 if(!url.startsWith('/')||url.startsWith('//'))throw new Error('invalid_redirect')
 return new Response(null,{status:303,headers:{Location:url,'Cache-Control':'no-store'}})
}
