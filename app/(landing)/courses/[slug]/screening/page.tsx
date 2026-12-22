import {headers} from 'next/headers'
import {transaction} from '../../../../../conversion/store'
import {publicConversionAccess} from '../../../../../conversion/public-checkout'
import {loadPublicOffering, offeringMetadata} from '../../../../../site/seo-content'
import {notFound} from 'next/navigation'
import {approvedPolicy} from '../../../../../offering/store'
import {parseScreeningConfig} from '../../../../../landing/screening-config'
import {csrfToken} from '../../../../../offering/request'
import {landingAsset} from '../../../../../landing/site'
export const dynamic='force-dynamic'
export async function generateMetadata({params}:{params:Promise<{slug:string}>}) {
 return offeringMetadata((await params).slug, 'screening')
}
export default async function GenericScreening({params}:{params:Promise<{slug:string}>}) {
 const {slug}=await params,data=await loadPublicOffering(slug)
 if(!data)notFound()
 let accessible=data.offering.state==='open'
 if(data.course.conversion){try{const {user}=await data.payload.auth({headers:await headers()});await transaction(data.payload.db.pool,db=>publicConversionAccess(db,data.course.id,user));accessible=true}catch{accessible=false}}
 if(!accessible||!data.course.landing.screeningPolicy)notFound()
 const snapshot=await approvedPolicy(data.payload.db.pool,data.course.landing.screeningPolicy,'screening')
 const config=parseScreeningConfig(JSON.stringify(snapshot)),secret=process.env.PAYLOAD_SECRET||''
 if(!config.ok||config.value.draft||secret.length<32)notFound()
 const c=config.value
 return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
 <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame"><h1>{data.course.title}</h1><p>{c.intro}</p>
 <form className="consent-form" method="post" action={`/courses/${encodeURIComponent(slug)}/screening/submit`}>
 <input type="hidden" name="csrf" value={csrfToken(slug,secret)}/><input type="hidden" name="version" value={c.version}/>
 {c.questions.map(q=><fieldset key={q.id}><legend>{q.text}</legend><label><input type="radio" name={'answer_'+q.id} value="yes" required/>כן</label><label><input type="radio" name={'answer_'+q.id} value="no" required/>לא</label></fieldset>)}
 <button className="button primary" type="submit">המשך</button></form></section></main></>
}
