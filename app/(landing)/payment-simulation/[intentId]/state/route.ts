import {getPayload} from 'payload'
import config from '@payload-config'
import {requirePaymentSimulation} from '../../../../../simulation/config'
import {simulationEvidence} from '../../../../../simulation/service'
export async function GET(request:Request,{params}:{params:Promise<{intentId:string}>}){
 try{
 requirePaymentSimulation()
 const {intentId}=await params
 if(!/^[a-f0-9-]{36}$/i.test(intentId))throw Error('unavailable')
 const payload=await getPayload({config}),{user}=await payload.auth({headers:request.headers})
 return Response.json(await simulationEvidence(payload.db.pool,user,intentId),{headers:{'Cache-Control':'no-store'}})
 }catch{return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})}
}
