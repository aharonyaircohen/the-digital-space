/* eslint-disable @next/next/no-html-link-for-pages -- Full-page navigation preserves the independent landing layout. */
/* eslint-disable @next/next/no-img-element */
import type {Metadata} from 'next'
import {googleConfig} from '../../../../../auth/google-config'
import {introWhatsAppUrl, landingAsset, landingPath, landingTitle} from '../../../../../landing/site'
import {LearnerThemeControl} from '../../../../(learner)/_components/learner-theme'

export const metadata: Metadata = {
  title: {absolute: `נרשמתם | ${landingTitle}`},
  robots: {index: false, follow: false},
}

export default function WelcomePage() {
  const google = googleConfig()
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <link rel="stylesheet" href={landingAsset('consent.css')} />
    <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
    <span id="top" />
    <header className="mast">
      <div className="frame mast-inner">
        <a href={landingPath} className="brand" aria-label="מסע בנשימה, חזרה לדף הקורס">
          <img src={landingAsset('mark.svg')} width="38" height="38" alt="" />מסע בנשימה
        </a>
        <LearnerThemeControl />
      </div>
    </header>
    <main id="main" className="consent-main" tabIndex={-1}>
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
    <footer className="footer"><div className="frame">
      <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />מסע בנשימה</a>
      <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
    </div></footer>
  </>
}
