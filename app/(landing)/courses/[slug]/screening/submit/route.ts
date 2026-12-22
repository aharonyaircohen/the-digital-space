import {publicConversionAccess} from '../../../../../../conversion/public-checkout'
import {getPayload} from 'payload'
import config from '@payload-config'
import {sameOrigin,validCsrf} from '../../../../../../offering/request'
import {approvedPolicy,readOffering,offeringOptions,digest} from '../../../../../../offering/store'
import {resolveCourseOffering} from '../../../../../../offering/domain'
import {parseScreeningConfig} from '../../../../../../landing/screening-config'
import {parseScreeningAnswers} from '../../../../../../landing/screening'
import {signScreeningPass,screeningCookie} from '../../../../../../offering/screening'
import {inTransaction} from '../../../../../../database/transaction'
import {clientIpFromHeaders} from '../../../../../../landing/coupon-rate'
import {readWebhookBody} from '../../../../../../integrations/webhook-body'
export async function POST(request:Request,{params}:{params:Promise<{slug:string}>}) {
 const {slug}=await params,secret=process.env.PAYLOAD_SECRET||'',origin=process.env.SERVER_URL||process.env.NEXT_PUBLIC_SERVER_URL||''
 if(!sameOrigin(request,origin)||!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return new Response(null,{status:403})
 const body=await readWebhookBody(request)
 if(body.oversized)return new Response(null,{status:413})
 const form=new FormData();for(const [k,v]of new URLSearchParams(Buffer.from(body.body).toString('utf8')))form.append(k,v)
 if(form.getAll('csrf').length!==1||!validCsrf(form.get('csrf'),slug,secret))return new Response(null,{status:403})
 form.delete('csrf')
 const payload=await getPayload({config}),ipHash=digest(clientIpFromHeaders(request.headers))
 const {user}=await payload.auth({headers:request.headers})
 const result=await inTransaction(payload.db.pool,async db=>{
  await db.query('SELECT pg_advisory_xact_lock(734841,hashtext($1))',[ipHash])
  const {rows:[count]}=await db.query("SELECT count(*)::int n FROM offering_attempts WHERE ip_hash=$1 AND created_at>now()-interval '15 minutes'",[ipHash])
  if(count.n>=5)return null
  await db.query('INSERT INTO offering_attempts(ip_hash,email_hash) VALUES($1,$1)',[ipHash])
  const course=await readOffering(db,slug,true)
  if(course?.conversion){try{await publicConversionAccess(db,course.id,user)}catch{return null}}
  if(!course||!course.conversion&&resolveCourseOffering(course,new Date(),offeringOptions()).state!=='open'||!course.landing.screeningPolicy)return null
  const policy=await approvedPolicy(db,course.landing.screeningPolicy,'screening'),parsed=parseScreeningConfig(JSON.stringify(policy))
  if(!parsed.ok||parsed.value.draft)return null
  const answers=parseScreeningAnswers(form,parsed.value);if(!answers.ok)return null
  const {rows:[record]}=await db.query<{id:number}>(`INSERT INTO course_screenings(outcome,wording_version,slug,course_id) VALUES($1,$2,$3,$4) RETURNING id`,[answers.anyYes?'stopped':'passed',course.landing.screeningPolicy,slug,course.id])
  return {id:record.id,revision:course.landing.screeningPolicy,passed:!answers.anyYes}
 })
 if(!result)return new Response(null,{status:400})
 const headers:Record<string,string>={Location:`/courses/${encodeURIComponent(slug)}/${result.passed?'consent':'screening/stop'}`,'Cache-Control':'no-store'}
 if(result.passed)headers['Set-Cookie']=`${screeningCookie(slug)}=${signScreeningPass(slug,result.revision,result.id,secret)}; Path=/courses/${encodeURIComponent(slug)}; HttpOnly; SameSite=Lax; Max-Age=1800${new URL(origin).protocol==='https:'?'; Secure':''}`
 return new Response(null,{status:303,headers})
}
