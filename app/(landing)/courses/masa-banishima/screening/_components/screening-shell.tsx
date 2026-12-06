/* eslint-disable @next/next/no-img-element */
import type {ReactNode} from 'react'
import {coursePageHref, helpEmail, helpMailto} from '../../../../../(learner)/_components/auth-notices'
import {LearnerThemeControl} from '../../../../../(learner)/_components/learner-theme'
import {landingAsset, landingPath, landingTitle} from '../../../../../../landing/site'

export function ScreeningShell({children, title = 'שאלון התאמה'}: {children: ReactNode; title?: string}) {
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <link rel="stylesheet" href={landingAsset('consent.css')} />
    <link rel="stylesheet" href={landingAsset('screening.css')} />
    <link rel="icon" href={landingAsset('mark.svg')} type="image/svg+xml" />
    <a className="skip" href="#main">דילוג לתוכן</a>
    <span id="top" />
    <header className="mast">
      <div className="frame mast-inner">
        <a href={landingPath} className="brand" aria-label={`${landingTitle}, חזרה לדף הקורס`}>
          <img src={landingAsset('mark.svg')} width="38" height="38" alt="" />{landingTitle}
        </a>
        <LearnerThemeControl />
      </div>
    </header>
    <main id="main" className="consent-main screening-main" tabIndex={-1} dir="rtl" aria-labelledby="screening-title">
      <section className="consent-card frame screening-card">
        <p className="label"><span className="pin"></span> {title}</p>
        {children}
      </section>
    </main>
    <footer className="footer"><div className="frame">
      <a className="brand" href={landingPath}><img src={landingAsset('mark.svg')} width="30" height="30" alt="" />{landingTitle}</a>
      <small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small>
    </div></footer>
  </>
}

export function ScreeningUnavailable() {
  return <ScreeningShell>
    <h1 id="screening-title">השאלון אינו זמין כרגע</h1>
    <p className="consent-lead">אפשר לחזור לדף הקורס או לכתוב לנו ונעזור.</p>
    <p className="screening-links">
      <a href={helpMailto} dir="ltr">{helpEmail}</a>
      <a href={coursePageHref}>חזרה לדף הקורס <span aria-hidden="true">↗</span></a>
    </p>
  </ScreeningShell>
}
