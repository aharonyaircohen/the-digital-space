import Link from 'next/link'
import {headers,cookies} from 'next/headers'
import {notFound,redirect} from 'next/navigation'
import {getPayload} from 'payload'
import config from '@payload-config'
import {paymentSimulationEnabled} from '../../../../../simulation/config'
import {simulationLearner} from '../../../../../simulation/policy'
import {SimulationPanel} from '../../../../../simulation/panel'
import {csrfToken} from '../../../../../offering/request'
import {readOffering,approvedPolicy} from '../../../../../offering/store'
import {freshScreeningPass,screeningCookie} from '../../../../../offering/screening'
export const dynamic='force-dynamic'
export const metadata={title:'Simulated payment',robots:{index:false,follow:false}}
export default async function SimulationEntry(){
 if(!paymentSimulationEnabled())notFound()
 const payload=await getPayload({config}),{user}=await payload.auth({headers:await headers()})
 if(!user)redirect('/login?next='+encodeURIComponent('/courses/masa-banishima/payment-simulation'))
 let learner
 try{learner=await simulationLearner(payload.db.pool,user)}catch{notFound()}
 const course=await readOffering(payload.db.pool,'masa-banishima')
 const consent=course?.landing.consentRevision?await approvedPolicy(payload.db.pool,course.landing.consentRevision,'consent'):null
 if(!course||!consent)return <SimulationPanel><p role="status">Checkout configuration unavailable.</p></SimulationPanel>
 if(course.landing.screeningPolicy&&!await freshScreeningPass(payload.db.pool,(await cookies()).get(screeningCookie('masa-banishima'))?.value,'masa-banishima',course.id,course.landing.screeningPolicy,process.env.PAYLOAD_SECRET||''))return <SimulationPanel><p>Screening required.</p><Link className="simulation-link" href="/courses/masa-banishima/screening">Screening</Link></SimulationPanel>
 return <SimulationPanel><p lang="he" dir="rtl">{course.title}</p><form method="post" action="/courses/masa-banishima/payment-simulation/start">
 <input type="hidden" name="csrf" value={csrfToken('simulation-start',process.env.PAYLOAD_SECRET||'')}/>
 <input type="hidden" name="consentRevision" value={course.landing.consentRevision!}/>
 <label>First name<input name="firstName" required maxLength={80} autoComplete="given-name"/></label>
 <label>Last name<input name="lastName" required maxLength={80} autoComplete="family-name"/></label>
 <label>Email<input type="email" name="email" value={learner.email} readOnly/></label>
 <label lang="he" dir="rtl"><input type="checkbox" name="safety" value="on" required/>{String(consent.wording)}</label>
 <button type="submit">Continue</button></form></SimulationPanel>
}
