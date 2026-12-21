import {loadPublicOffering, offeringMetadata} from '../../../../../site/seo-content'
import Link from 'next/link'
import {notFound} from 'next/navigation'
import {landingAsset} from '../../../../../landing/site'
export const dynamic='force-dynamic'
export async function generateMetadata({params}:{params:Promise<{slug:string}>}) {
 return offeringMetadata((await params).slug, 'welcome')
}
/** Public redirect is informational only and never writes enrollment or payment state. */
export default async function GenericWelcome({params}:{params:Promise<{slug:string}>}) {
 const {slug}=await params,data=await loadPublicOffering(slug);if(!data)notFound()
 return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
 <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame"><h1>{data.course.title}</h1><Link href="/login">כניסה</Link></section></main></>
}
