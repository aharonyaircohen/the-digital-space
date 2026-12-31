import {simulationJourney} from '../../../../../../simulation/prerequisites'
import {getPayload} from 'payload'
import config from '@payload-config'
import {cookies} from 'next/headers'
import {simulationForm,simulationRedirect} from '../../../../../../simulation/http'
import {startSimulation} from '../../../../../../simulation/service'
import {parseConsentForm} from '../../../../../../landing/consent-parse'
import {screeningCookie} from '../../../../../../offering/screening'
export async function POST(request:Request){
 try{
 const form=await simulationForm(request,'simulation-start'),parsed=parseConsentForm(form)
 if(!parsed.ok)return new Response(null,{status:400})
 const payload=await getPayload({config}),{user}=await payload.auth({headers:request.headers})
 const result=await startSimulation(payload.db.pool,user,{fields:parsed.value,revision:String(form.get('consentRevision')||''),ip:'simulation',journey:simulationJourney(form.get('journey')),screeningPass:(await cookies()).get(screeningCookie('masa-banishima'))?.value})
 return simulationRedirect(result.url)
 }catch{return new Response('Simulation unavailable',{status:403,headers:{'Cache-Control':'no-store'}})}
}
