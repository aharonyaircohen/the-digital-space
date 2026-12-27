import type {Metadata} from 'next'
import {loadPublicOffering} from '../../../../../site/seo-content'
import {metadataForContent} from '../../../../../site/seo'
import {notFound} from 'next/navigation'
import {getPayload} from 'payload'
import config from '@payload-config'
import {publicCourse} from '../../../../../waitlist/postgres'
import {unsafeText} from '../../../../../waitlist/normalize'
import {activationReady} from '../../../../../waitlist/policy'
import {waitlistCopy as copy} from '../../../../../waitlist/copy'
import {WaitlistForm} from './waitlist-form'
import './waitlist.css'
export const dynamic='force-dynamic'
export async function generateMetadata({params,searchParams}: {params:Promise<{slug:string}>;searchParams:Promise<{cohort?:string}>}):Promise<Metadata> {
  if (!activationReady()) notFound()
  const {slug}=await params, search=await searchParams
  const course=await publicCourse((await getPayload({config})).db.pool,slug,search.cohort)
  if (!course) notFound()
  const offering=await loadPublicOffering(slug)
  const image=offering?.shareImageUrl || offering?.heroUrl
  return metadataForContent({
    path:'/courses/'+encodeURIComponent(slug)+'/waitlist',
    title:course.title,
    description:course.config.short_description,
    image:image?{url:image}:undefined,
    robots:{index:false,follow:false},
  })
}
export default async function WaitlistPage({params,searchParams}: {params:Promise<{slug:string}>;searchParams:Promise<{cohort?:string;sent?:string}&Record<string,string|undefined>>}) {
  if (!activationReady()) notFound()
  const {slug}=await params, search=await searchParams
  const course=await publicCourse((await getPayload({config})).db.pool,slug,search.cohort)
  if (!course) notFound()
  const attribution:Record<string,string>={}
  for(const [query,key] of Object.entries({utm_source:'utmSource',utm_medium:'utmMedium',utm_campaign:'utmCampaign',utm_term:'utmTerm',utm_content:'utmContent'})) {
    const value=search[query]
    if(typeof value==='string'&&value.length<=200&&!unsafeText.test(value))attribution[key]=value
  }
  if(search.source&&['course_page','catalog','direct'].includes(search.source))attribution.source=search.source
  return <main id="learner-main" className="waitlist-main" dir="rtl">
    <article id="waitlist-card" className="waitlist-card">
      <p className="waitlist-context"><span>{course.title}</span>{course.cohortLabel || course.config.cohort_label ? <><span aria-hidden="true">·</span><span>{course.cohortLabel || course.config.cohort_label}</span></>:null}</p>
      <h1>{course.config.headline}</h1>
      <p>{course.config.short_description}</p>
      {course.config.estimated_price_label?<p className="waitlist-price"><bdi>{course.config.estimated_price_label}</bdi></p>:null}
      {course.mode==='waitlist'?<WaitlistForm slug={slug} cohortKey={search.cohort} confirmation={course.config.confirmation_message} confirmed={search.sent==='1'} attribution={attribution}/>:<p role="status">{copy.closed}</p>}
      <a className="waitlist-back" href={'/courses/'+encodeURIComponent(slug)}><span aria-hidden="true">→</span>חזרה לדף הקורס</a>
    </article>
  </main>
}
