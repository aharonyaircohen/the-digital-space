import {getPayload} from 'payload'
import config from '@payload-config'
import {simulationForm,simulationRedirect} from '../../../../../simulation/http'
import {finishSimulation} from '../../../../../simulation/service'
export async function POST(request:Request,{params}:{params:Promise<{intentId:string}>}){
 try{
 const {intentId}=await params,form=await simulationForm(request,'simulation:'+intentId),choice=form.get('outcome')
 if(choice!=='success'&&choice!=='failure')return new Response(null,{status:400})
 const payload=await getPayload({config}),{user}=await payload.auth({headers:request.headers})
 await finishSimulation(payload.db.pool,user,intentId,choice)
 return simulationRedirect('/payment-simulation/'+intentId)
 }catch{return new Response('Simulation unavailable',{status:403,headers:{'Cache-Control':'no-store'}})}
}
