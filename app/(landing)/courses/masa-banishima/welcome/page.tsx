import {headers} from 'next/headers'
import {getPayload} from 'payload'
import config from '@payload-config'
import {masaJourneyEnabled} from '../../../../../journey/policy'
import {masaPaymentStatus} from '../../../../../journey/status'
import {appEnvironment} from '../../../../../staging/environment'
import {metadataForContent} from '../../../../../site/seo'
/* eslint-disable @next/next/no-html-link-for-pages -- Full-page navigation preserves the independent landing layout. */
/* eslint-disable @next/next/no-img-element */
import type {Metadata} from 'next'
import {googleConfig} from '../../../../../auth/google-config'
import {introWhatsAppUrl, landingAsset, landingPath, landingTitle} from '../../../../../landing/site'

export const metadata: Metadata = metadataForContent({
  path: '/courses/masa-banishima/welcome', title: `נרשמתם | ${landingTitle}`,
  robots: {index: false, follow: false},
})

export const dynamic='force-dynamic'
export default async function WelcomePage() {
  if(masaJourneyEnabled()) {
    const payload=await getPayload({config}),{user}=await payload.auth({headers:await headers()})
    const status=await masaPaymentStatus(payload.db.pool,user)
    return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
      <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame">
      {status.paid?<><h1>ההרשמה הושלמה</h1><a className="button primary" href={'/learn/'+status.courseId}>לקורסים שלי</a></>:<><h1>{appEnvironment()==='staging'?({pending:'TEST — Payment pending verification',review:'TEST — Payment requires review',failed:'TEST — Payment window expired or order cancelled',paid:''}[status.state]):'—'}</h1><a className="button" href="/login?next=%2Fcourses%2Fmasa-banishima%2Fwelcome">לעמוד הכניסה</a></>}
      </section></main></>
  }
  const google = googleConfig()
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <link rel="stylesheet" href={landingAsset('consent.css')} />
    <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
    <span id="top" />
    <main id="learner-main" className="consent-main" tabIndex={-1}>
      <section className="consent-card frame">
        <p className="label"><span className="pin"></span> נרשמתם</p>
        <h1>ההרשמה הושלמה</h1>
        <p className="consent-lead">נרשמתם לקורס. היכנסו עם חשבון Google באותה כתובת אימייל שהזנתם, והצטרפו לקבוצת הוואטסאפ.</p>
        {google ? (
          <form method="post" action="/auth/google/attempt">
            <button className="button primary" type="submit">כניסה עם Google</button>
          </form>
        ) : (
          <p><a className="button primary" href="/login">לעמוד הכניסה</a></p>
        )}
        <p className="welcome-whatsapp">
          <a className="button" href={introWhatsAppUrl} target="_blank" rel="noopener noreferrer">
            קבוצת הוואטסאפ של הקורס <span aria-hidden="true">↗</span>
          </a>
        </p>
      </section>
    </main>
    <div className="footer"><div className="frame">
      <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />מסע בנשימה</a>
      <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
    </div></div>
  </>
}
