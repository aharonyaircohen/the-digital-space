import {loadPublicOffering, offeringMetadata} from '../../../../../../site/seo-content'
import {notFound} from 'next/navigation'
import {approvedPolicy} from '../../../../../../offering/store'
import {parseScreeningConfig} from '../../../../../../landing/screening-config'
import {landingAsset} from '../../../../../../landing/site'
export const dynamic='force-dynamic'
export async function generateMetadata({params}:{params:Promise<{slug:string}>}) {
 return offeringMetadata((await params).slug, 'screening/stop')
}
export default async function GenericScreeningStop({params}:{params:Promise<{slug:string}>}) {
 const data=await loadPublicOffering((await params).slug)
 if(!data?.course.landing.screeningPolicy)notFound()
 const policy=await approvedPolicy(data.payload.db.pool,data.course.landing.screeningPolicy,'screening'),parsed=parseScreeningConfig(JSON.stringify(policy))
 if(!parsed.ok)notFound()
 return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
 <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame"><h1>{parsed.value.stopTitle}</h1><p>{parsed.value.stopBody}</p></section></main></>
}
