import Link from 'next/link'
import {headers} from 'next/headers'
import {notFound} from 'next/navigation'
import {getPayload} from 'payload'
import config from '@payload-config'
import {paymentSimulationEnabled} from '../../../../simulation/config'
import {simulationPayment} from '../../../../simulation/service'
import {SimulationPanel} from '../../../../simulation/panel'
import {csrfToken} from '../../../../offering/request'
export const dynamic='force-dynamic'
export const metadata={title:'Simulated payment',robots:{index:false,follow:false}}
export default async function SimulatedPayment({params}:{params:Promise<{intentId:string}>}){
 if(!paymentSimulationEnabled())notFound()
 const {intentId}=await params,payload=await getPayload({config}),{user}=await payload.auth({headers:await headers()})
 let payment
 try{payment=await simulationPayment(payload.db.pool,user,intentId)}catch{notFound()}
 const success=payment.outcome==='enrolled'||payment.outcome==='already_enrolled'
 const terminal=!!payment.outcome||payment.status!=='created'||payment.expired
 return <SimulationPanel>{terminal?<><p role="status" className="simulation-result">{success?'Success':payment.outcome==='not_paid'?'Failure':'Expired'}</p>
 <p>{success?'Course access enabled.':'Course access was not granted by this payment.'}</p>
 {success&&<Link className="simulation-link" href="/courses/masa-banishima/welcome">Continue</Link>}
 <Link className="simulation-link" href="/courses/masa-banishima/payment-simulation">New simulation</Link></>:<><p>No charge. Choose an outcome.</p>
 <form method="post" action={`/payment-simulation/${intentId}/submit`}>
 <input type="hidden" name="csrf" value={csrfToken('simulation:'+intentId,process.env.PAYLOAD_SECRET||'')}/>
 <button name="outcome" value="success" type="submit">Success</button>
 <button name="outcome" value="failure" type="submit">Failure</button>
 </form></>}</SimulationPanel>
}
