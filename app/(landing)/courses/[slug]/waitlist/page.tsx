import {masaSlug} from '../../../../../waitlist/masa-copy'
import {PriceStages} from '../../../../../waitlist/price-stages'
import {EmphasisText} from '../../../../../site/emphasis'
import {publicLinkProps} from '../../../../../site/link-policy'
import {waitlistFormProfile} from '../../../../../waitlist/course-profile'
import {chronicDehydrationCopy as draft} from '../../../../../site/chronic-dehydration-draft-copy'
import {chronicDehydrationSlug} from '../../../../../courses/chronic-dehydration-policy'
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
  const profile = waitlistFormProfile(slug)
  const masa = slug === masaSlug
  const water = !!profile && !masa
  const payload = await getPayload({config})
  let backHref = '/courses/' + encodeURIComponent(slug)
  if (water) {
    const target = (await payload.find({collection: 'courses', overrideAccess: true, depth: 0, limit: 1, where: {slug: {equals: chronicDehydrationSlug}}})).docs[0]
    if (target) {
      const last = (await payload.find({collection: 'lessons', overrideAccess: true, depth: 0, limit: 1, sort: ['-position', '-id'], where: {course: {equals: target.id}}})).docs[0]
      if (last) backHref = `/learn/${target.id}/${last.id}`
    }
  }
  // Reuse the existing course context as the native heading when copy is absent.
  const hasHeadline = water || !!course.config.headline?.trim()
  const Context = hasHeadline ? 'p' : 'h1'
  const attribution:Record<string,string>={}
  for(const [query,key] of Object.entries({utm_source:'utmSource',utm_medium:'utmMedium',utm_campaign:'utmCampaign',utm_term:'utmTerm',utm_content:'utmContent'})) {
    const value=search[query]
    if(typeof value==='string'&&value.length<=200&&!unsafeText.test(value))attribution[key]=value
  }
  if(search.source&&['course_page','catalog','direct'].includes(search.source))attribution.source=search.source
  return <main id="learner-main" className="waitlist-main" dir="rtl">
    <article id="waitlist-card" className={`waitlist-card${water ? ' waitlist-card--water' : ''}`}>
      <Context className="waitlist-context"><span>{course.title}</span>{course.cohortLabel || course.config.cohort_label ? <><span aria-hidden="true">·</span><span>{course.cohortLabel || course.config.cohort_label}</span></>:null}</Context>
      {hasHeadline ? <h1>{water ? <><EmphasisText text={draft['waitlist.headline'].split(' - ')[0]}/>{' '}<span className="waitlist-headline-tail">{'- ' + draft['waitlist.headline'].split(' - ')[1]}</span></> : course.config.headline}</h1> : null}
      {!water || course.mode !== 'waitlist' ? <p>{water ? draft['waitlist.description'] : course.config.short_description}</p> : null}
      {!masa && !profile && course.config.estimated_price_label?<p className="waitlist-price"><bdi>{course.config.estimated_price_label}</bdi></p>:null}
      <PriceStages stages={course.config.price_stages}/>
      {course.mode==='waitlist'?<WaitlistForm formHint={course.config.form_hint} submitNote={course.config.submit_note} description={water ? draft['waitlist.description'] : undefined} slug={slug} cohortKey={search.cohort} profile={profile} confirmation={water ? draft['waitlist.confirmation'] : course.config.confirmation_message} confirmed={!profile && search.sent==='1'} attribution={attribution}/>:<p role="status">{copy.closed}</p>}
      <a className="waitlist-back" href={backHref} {...publicLinkProps(backHref)}><span aria-hidden="true">→</span>חזרה לדף הקורס</a>
    </article>
  </main>
}
