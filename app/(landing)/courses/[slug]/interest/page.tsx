import {metadataForContent} from '../../../../../site/seo'
/* eslint-disable @next/next/no-img-element */
import type {Metadata} from 'next'
import {notFound, redirect} from 'next/navigation'
import {cache} from 'react'
import {getPayload} from 'payload'
import config from '@payload-config'
import {interestCopy} from '../../../../../landing/interest-copy'
import {findInterestCourse, interestFooterSafety, interestSubmitPath} from '../../../../../landing/interest'
import {INTEREST_HONEYPOT_FIELD} from '../../../../../landing/interest-parse'
import {marketingOptInWordingS8} from '../../../../../landing/marketing-opt-in'
import {landingAsset} from '../../../../../landing/site'

export const dynamic = 'force-dynamic'

// generateMetadata and the page render share one course lookup per request.
const loadInterestCourse = cache(async (slug: string) => {
  const payload = await getPayload({config})
  return findInterestCourse(payload, slug)
})

export async function generateMetadata({params}: {params: Promise<{slug: string}>}): Promise<Metadata> {
  const {slug} = await params
  const course = await loadInterestCourse(slug)
  const robots = {index: false, follow: false}
  // The title is the course's own title; the flag-off and missing cases still 404 in the page.
  return metadataForContent({path: `/courses/${encodeURIComponent(slug)}/interest`, title: course?.title || interestCopy.title, description: interestCopy.lead, robots})
}

export default async function InterestPage({params, searchParams}: {
  params: Promise<{slug: string}>
  searchParams: Promise<{sent?: string; error?: string}>
}) {
  const {slug} = await params
  const {sent, error} = await searchParams
  const payload = await getPayload({config})
  const {rows} = await payload.db.pool.query('SELECT p.id FROM course_registration_policies p JOIN courses c ON c.id=p.course_id WHERE c.slug=$1',[slug])
  if (rows.length) redirect('/courses/'+encodeURIComponent(slug)+'/waitlist')
  const course = await loadInterestCourse(slug)
  if (!course) notFound()

  const submitted = sent === '1'
  const errorMessage = error === 'rate' ? interestCopy.rateLimited : error ? interestCopy.error : ''
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <link rel="stylesheet" href={landingAsset('consent.css')} />
    <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
    <a className="skip" href="#learner-main">{interestCopy.skipLink}</a>
    <span id="top" />
    <main id="learner-main" className="consent-main" tabIndex={-1}>
      <section className="consent-card frame">
        <h1>{interestCopy.title}</h1>
        <p className="consent-lead">{interestCopy.lead}</p>
        {submitted ? <p role="status">{interestCopy.success}</p> : <>
          {errorMessage ? <p className="consent-error" role="alert">{errorMessage}</p> : null}
          <form id="interest-form" method="post" action={interestSubmitPath(slug)} className="consent-form">
            <label>{interestCopy.nameLabel}
              <input type="text" name="name" autoComplete="name" required maxLength={120} />
            </label>
            <label>{interestCopy.emailLabel}
              <input type="email" name="email" autoComplete="email" dir="ltr" required maxLength={160} />
            </label>
            <label>{interestCopy.phoneLabel} <span className="consent-optional">{interestCopy.optionalMarker}</span>
              <input type="tel" name="phone" autoComplete="tel" dir="ltr" maxLength={30} />
            </label>
            <label className="consent-marketing">
              <input type="checkbox" name="marketing" value="on" />
              <span>{marketingOptInWordingS8}</span>
            </label>
            <div aria-hidden="true" style={{position: 'absolute', insetInlineStart: '-10000px', width: '1px', height: '1px', overflow: 'hidden'}}>
              <label>{interestCopy.honeypotLabel}
                <input type="text" name={INTEREST_HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" />
              </label>
            </div>
            <div className="consent-cta">
              <button className="button primary" type="submit">{interestCopy.submit}</button>
            </div>
          </form>
        </>}
      </section>
    </main>
    <div className="footer"><div className="frame">
      <span className="brand">
        <img src={landingAsset('mark.svg')} width="30" height="30" alt="" />{interestCopy.brandName}
      </span>
      <small>{interestFooterSafety}</small>
    </div></div>
  </>
}
