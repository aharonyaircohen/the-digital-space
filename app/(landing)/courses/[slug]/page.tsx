/* eslint-disable @next/next/no-img-element */
import {publicLinkProps} from '../../../../site/link-policy'
import {notFound} from 'next/navigation'
import type {Metadata} from 'next'
import {publicOffering} from '../../../../offering/runtime'
import {formatOfferingDate} from '../../../../offering/domain'
import {landingAsset} from '../../../../landing/site'
export const dynamic='force-dynamic'
export async function generateMetadata({params}:{params:Promise<{slug:string}>}):Promise<Metadata> {
 const data=await publicOffering((await params).slug)
 return data?{title:data.course.landing.seoTitle||data.course.title,description:data.course.landing.seoDescription||undefined,openGraph:{images:data.shareImageUrl?[data.shareImageUrl]:undefined}}:{}
}
function entries(value:unknown): {title:string;body:string}[] {
 return Array.isArray(value)?value.filter((v):v is {title:string;body:string}=>v&&typeof v==='object'&&typeof v.title==='string'&&typeof v.body==='string').slice(0,30):[]
}
export default async function CourseLanding({params}:{params:Promise<{slug:string}>}) {
 const data=await publicOffering((await params).slug)
 if (!data) notFound()
 const {course,offering}=data
 return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
 <main id="learner-main" className="consent-main" dir="rtl"><article className="consent-card frame">
 <h1>{course.landing.heroTitle||course.title}</h1>{data.heroUrl?<img src={data.heroUrl} alt="" style={{maxWidth:'100%',height:'auto'}}/>:null}<p className="consent-lead">{course.landing.lead}</p>
 {entries(course.landing.sections).map((s,i)=><section key={i}><h2>{s.title}</h2><p>{s.body}</p></section>)}
 {course.schedule?.datesAnnounced&&course.schedule.startsAt?<p>{formatOfferingDate(course.schedule.startsAt,course.schedule.timeZone||undefined)}</p>:null}
 {offering.priceLabel?<p className="cta-price">{offering.priceLabel}</p>:null}
 {offering.cta?<a className="button primary" href={offering.cta} {...publicLinkProps(offering.cta)}>{offering.state==='interest'?'לעדכון כשהקורס ייפתח':'אישור והרשמה לתשלום'}</a>:<p>ההרשמה למחזור הבא תיפתח בקרוב</p>}
 {entries(course.landing.faqs).map((s,i)=><details key={i}><summary>{s.title}</summary><p>{s.body}</p></details>)}
 {course.landing.whatsAppUrl&&/^https:\/\/(?:chat\.whatsapp\.com|wa\.me)\/[a-zA-Z0-9]+$/.test(course.landing.whatsAppUrl)?<a href={course.landing.whatsAppUrl} {...publicLinkProps(course.landing.whatsAppUrl)}>WhatsApp</a>:null}
 </article></main></>
}
