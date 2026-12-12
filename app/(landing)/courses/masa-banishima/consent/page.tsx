/* eslint-disable @next/next/no-img-element */
import {headers} from 'next/headers'
import {redirect} from 'next/navigation'
import {getPayload} from 'payload'
import config from '../../../../../payload.config'
import {googleConfig, googleRegistrationPath} from '../../../../../auth/google-config'
import type {Metadata} from 'next'
import {marketingOptInWording} from '../../../../../landing/marketing-opt-in'
import {consentSubmitPath, isRegistrationOpen, landingAsset, landingPath, landingPriceLabel, landingTitle, safetyWording, scholarshipFieldHint, scholarshipFieldLabel} from '../../../../../landing/site'
import {LearnerThemeControl} from '../../../../(learner)/_components/learner-theme'

export const metadata: Metadata = {
  title: {absolute: `אישור לפני תשלום | ${landingTitle}`},
  robots: {index: false, follow: false},
}

export default async function ConsentPage({searchParams}: {searchParams: Promise<{error?: string}>}) {
  const {error} = await searchParams
  // Read on every request; awaiting searchParams keeps this route dynamic.
  if (!isRegistrationOpen()) {
    return <>
      <link rel="stylesheet" href={landingAsset('design.css')} />
      <link rel="stylesheet" href={landingAsset('consent.css')} />
      <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
      <a className="skip" href="#main">דילוג לתוכן</a>
      <span id="top" />
      <header className="mast">
        <div className="frame mast-inner">
          <a href={landingPath} className="brand" aria-label="מסע בנשימה, חזרה לדף הקורס">
            <img src={landingAsset('mark.svg')} width="38" height="38" alt="" />מסע בנשימה
          </a>
          <LearnerThemeControl />
        </div>
      </header>
      <main id="main" className="consent-main" tabIndex={-1} dir="rtl">
        <section className="consent-card frame">
          <p className="label"><span className="pin"></span> לפני התשלום</p>
          <h1>ההרשמה למחזור הבא תיפתח בקרוב</h1>
          <p className="consent-lead">ההרשמה למחזור הבא תיפתח בקרוב. המועד החדש יפורסם בקרוב.</p>
          <p><a href={landingPath}>חזרה לדף הקורס <span aria-hidden="true">↗</span></a></p>
        </section>
      </main>
      <footer className="footer"><div className="frame">
        <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />מסע בנשימה</a>
        <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
      </div></footer>
    </>
  }
  let learnerEmail: string | undefined
  if (googleConfig()) {
    const payload = await getPayload({config})
    const {user} = await payload.auth({headers: await headers()})
    if (!user || user.role !== 'learner' || user.disabled) {
      redirect('/login?' + new URLSearchParams({next: googleRegistrationPath}))
    }
    learnerEmail = user.email
  }
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <link rel="stylesheet" href={landingAsset('consent.css')} />
    <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
    <a className="skip" href="#consent-form">דילוג לטופס</a>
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
        <p className="label"><span className="pin"></span> לפני התשלום</p>
        <h1>אישור והרשמה לתשלום</h1>
        <p className="consent-lead">אחרי האישור תועברו לעמוד התשלום.</p>
        {error ? <p className="consent-error" role="alert">{error}</p> : null}
        <form id="consent-form" method="post" action={consentSubmitPath} className="consent-form">
          <label className="consent-safety">
            <input type="checkbox" name="safety" value="on" required />
            <span>{safetyWording}</span>
          </label>
          <label className="consent-marketing">
            <input type="checkbox" name="marketing" value="on" />
            <span>{marketingOptInWording}</span>
          </label>
          <label>שם פרטי
            <input type="text" name="firstName" autoComplete="given-name" required maxLength={80} />
          </label>
          <label>שם משפחה
            <input type="text" name="lastName" autoComplete="family-name" required maxLength={80} />
          </label>
          <label>אימייל
            <input type="email" name="email" defaultValue={learnerEmail} autoComplete="email" dir="ltr" required maxLength={160} />
          </label>
          <label>טלפון <span className="consent-optional">(רשות)</span>
            <input type="tel" name="phone" autoComplete="tel" dir="ltr" maxLength={30} />
          </label>
          <label>{scholarshipFieldLabel} <span className="consent-optional">(רשות)</span>
            <input type="text" name="scholarshipCode" autoComplete="off" dir="ltr" maxLength={40} spellCheck={false} />
            <span className="consent-hint">{scholarshipFieldHint}</span>
          </label>
          <div className="consent-cta"><button className="button primary" type="submit">המשך לתשלום <span aria-hidden="true">↗</span></button><span className="cta-price">{landingPriceLabel}</span></div>
        </form>
      </section>
    </main>
    <footer className="footer"><div className="frame">
      <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />מסע בנשימה</a>
      <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
    </div></footer>
  </>
}
