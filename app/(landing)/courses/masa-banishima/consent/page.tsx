import {growMakeFeatureEnabled} from '../../../../../offering/grow-make-config'
import {paymentSimulationEnabled} from '../../../../../simulation/config'
import {simulationLearner} from '../../../../../simulation/policy'
import {metadataForContent} from '../../../../../site/seo'
import GenericConsent from '../../[slug]/consent/page'
import {legacyOffering} from '../../../../../landing/lifecycle'
import {legacyCheckoutIsActive} from '../../../../../landing/lifecycle'
/* eslint-disable @next/next/no-img-element */
import {headers} from 'next/headers'
import {redirect} from 'next/navigation'
import {getPayload} from 'payload'
import config from '../../../../../payload.config'
import {googleConfig, googleRegistrationPath} from '../../../../../auth/google-config'
import type {Metadata} from 'next'
import {marketingOptInWording} from '../../../../../landing/marketing-opt-in'
import {consentSubmitPath, isRegistrationOpen, landingAsset, landingPath, landingPriceLabel, landingTitle, safetyWording, scholarshipFieldHint, scholarshipFieldLabel} from '../../../../../landing/site'

export const metadata: Metadata = metadataForContent({
  path: '/courses/masa-banishima/consent', title: `אישור לפני תשלום | ${landingTitle}`,
  robots: {index: false, follow: false},
})

export default async function ConsentPage({searchParams}: {searchParams: Promise<{error?: string;coupon?:string;intent?:string}>}) {
  if(paymentSimulationEnabled()) {
    const payload=await getPayload({config}),{user}=await payload.auth({headers:await headers()})
    let allowed=false
    try{await simulationLearner(payload.db.pool,user);allowed=true}catch{/* Public behavior is unchanged. */}
    if(allowed)redirect('/courses/masa-banishima/payment-simulation')
  }
  if(growMakeFeatureEnabled()||await legacyOffering()) return GenericConsent({params:Promise.resolve({slug:'masa-banishima'}),searchParams})
  const {error} = await searchParams
  // Read on every request; awaiting searchParams keeps this route dynamic.
  if (!isRegistrationOpen() || !await legacyCheckoutIsActive()) {
    return <>
      <link rel="stylesheet" href={landingAsset('design.css')} />
      <link rel="stylesheet" href={landingAsset('consent.css')} />
      <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
      <a className="skip" href="#learner-main">דילוג לתוכן</a>
      <span id="top" />
      <main id="learner-main" className="consent-main" tabIndex={-1} dir="rtl">
        <section className="consent-card frame">
          <p className="label"><span className="pin"></span> לפני התשלום</p>
          <h1>ההרשמה למחזור הבא תיפתח בקרוב</h1>
          <p className="consent-lead">ההרשמה למחזור הבא תיפתח בקרוב. המועד החדש יפורסם בקרוב.</p>
          <p><a href={landingPath}>חזרה לדף הקורס <span aria-hidden="true">↗</span></a></p>
        </section>
      </main>
      <div className="footer"><div className="frame">
        <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />מסע בנשימה</a>
        <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
      </div></div>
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
    <main id="learner-main" className="consent-main" tabIndex={-1}>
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
    <div className="footer"><div className="frame">
      <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />מסע בנשימה</a>
      <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
    </div></div>
  </>
}
