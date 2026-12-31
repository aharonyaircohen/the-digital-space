import {bindMasaCancellationPolicy} from '../../../../content/masa-cancellation-copy.ts'
import directCopy from '../../../../content/masa-direct-approved-copy.json'
import approvedShortCopy from '../../../../content/masa-short-approved-copy.json'
import {ResearchLink, Testimonials, meetingTime} from './_components/Testimonials'
import {masaCopy} from '../../../../waitlist/masa-copy.ts'
import type {resolveCourseOffering} from '../../../../offering/domain'
/* eslint-disable @next/next/no-html-link-for-pages -- Full-page navigation preserves the independent landing layout. */
/* eslint-disable @next/next/no-img-element */
import {LandingNav} from './_components/LandingNav'
import {LandingExperience} from './_components/experience'
import {landingAsset, landingCanonical, introWhatsAppUrl, isIntroEveningVisible, courseDatesAnnounced as legacyCourseDatesAnnounced, isRegistrationOpen, isScreeningEnabled, screeningPath} from '../../../../landing/site'

import type {ReactNode} from 'react'
import {EmphasisText} from '../../../../site/emphasis'
import type {JourneyCopy} from '../../../../site/journey'
const canonical = landingCanonical()

export function JourneyBody({copy, overview, priceStages, checkoutActive = true,offering,silenceLevels,shortLanding = false}: {offering?:ReturnType<typeof resolveCourseOffering>|null;copy: JourneyCopy; overview?: ReactNode; priceStages?: ReactNode; silenceLevels?: ReactNode; shortLanding?: boolean; checkoutActive?: boolean}) {
  const shareWhatsApp = 'https://wa.me/?text=' + encodeURIComponent(canonical)
  const courseDatesAnnounced = offering ? offering.datesAnnounced : legacyCourseDatesAnnounced
  const showIntroEvening = offering ? offering.introEveningVisible : courseDatesAnnounced && isIntroEveningVisible()
  // Evaluated at render (build and ISR), never cached in a module-level constant.
  const registrationOpen = offering ? offering.state==='open' && checkoutActive : isRegistrationOpen() && checkoutActive
  const interest = offering?.state === 'interest'
  const interestCta = interest && typeof offering.cta === 'string' && offering.cta.startsWith('/courses/') && !/[\\\s?#]/.test(offering.cta) ? offering.cta : null
  const screeningEnabled = offering ? offering.screeningRequired : isScreeningEnabled()
  // One published CMS explanation serves the FAQ and both signup decisions.
  const registrationSummary = interest ? <>{masaCopy.badge}<br />{masaCopy.note}</> : registrationOpen ? <>{courseDatesAnnounced ? <>{copy.faqAnnouncedPricePrefix}{copy.priceLabel}{copy.faqAnnouncedDate}{screeningEnabled ? <>{copy.faqAnnouncedScreening}</> : <>{copy.faqAnnouncedConsent}</>}</> : <>{copy.faqUnannouncedPricePrefix}{copy.priceLabel}{copy.faqUnannouncedDate}{screeningEnabled ? <>{copy.faqUnannouncedScreening}</> : <>{copy.faqUnannouncedConsent}</>}</>}{' '}{directCopy.refundLine}</> : <>{copy.faqClosedAnswer}</>
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <LandingExperience />
    <a className="skip" href="#learner-main">{copy.skipLink}</a>
      <span id="top" />
      {shortLanding ? <LandingNav shortLanding/> : <LandingNav/>}
      <main id="learner-main" tabIndex={-1}>
        <section className="hero" aria-labelledby="title">
          <div className="frame hero-body">
            <div className="hero-copy">
              <p className="hero-name">{copy.heroName}</p>
              <div className="hero-questions">
                <p>{copy.heroQuietQuestion}</p>
                <p>{copy.heroBreathQuestion}</p>
              </div>
              <h1 id="title">{copy.heroTitle}</h1>
              <p className="hero-sub">{copy.heroSubtitle}</p>
              {interest && priceStages}
              {shortLanding && <p className="registration-note">{meetingTime}</p>}
              {interest && <div className="waitlist-actions">
                {interestCta && <a className="button primary" href={interestCta} aria-describedby="hero-waitlist-note">{masaCopy.cardCta}</a>}
                <p className="registration-note" id="hero-waitlist-note">{masaCopy.note}</p>
                {shortLanding ? <a className="button secondary" href="#journey">{copy.heroDetailsLabel}<span aria-hidden="true">{copy.heroDetailsArrow}</span></a> : <a className="button secondary" href="#details">{copy.heroDetailsLabel}<span aria-hidden="true">{copy.heroDetailsArrow}</span></a>}
              </div>}
              {!interest && (shortLanding ? <a className="button secondary" href="#journey">{copy.heroDetailsLabel}<span aria-hidden="true">{copy.heroDetailsArrow}</span></a> : <a className="button secondary" href="#details">{copy.heroDetailsLabel}<span aria-hidden="true">{copy.heroDetailsArrow}</span></a>)}
              {registrationOpen ? (screeningEnabled ? <span className="save-spot-with-price screening-signup"><a className="button primary save-spot" href={screeningPath} aria-describedby="hero-registration-note">{copy.heroScreeningSignupLabel}<span aria-hidden="true">{copy.heroScreeningSignupArrow}</span></a><span className="cta-price">{copy.priceLabel}</span></span> : <span className="save-spot-with-price"><a className="button primary save-spot" href="/courses/masa-banishima/consent" aria-describedby="hero-registration-note">{copy.heroConsentSignupLabel}<span aria-hidden="true">{copy.heroConsentSignupArrow}</span></a><span className="cta-price">{copy.priceLabel}</span></span>) : null}
              {registrationOpen && <p className="registration-note" id="hero-registration-note">{registrationSummary}</p>}
              {showIntroEvening ? <a className="hero-intro-link" href="#intro-evening">{copy.heroIntroLabel}<span aria-hidden="true">{copy.heroIntroArrow}</span></a> : null}
            </div>
            <div className="hero-visual">
              <figure className="hero-art" aria-hidden="true">
                <div className="hero-orbit" data-drift>
                  <img src="/courses/masa-banishima/hero.webp" width="760" height="710" alt="" fetchPriority="high" />
                </div>
              </figure>
            </div>
          </div>
        </section>

        <section className="journey" id="journey" aria-labelledby="journey-title">
          <div className="frame">
            <div className="journey-head" data-reveal>
              <div><p className="label"><span className="pin"></span>{copy.journeyEyebrow}</p><h2 id="journey-title">{shortLanding ? approvedShortCopy.journeyTitleFirst : copy.journeyTitleFirst}<br /><span>{shortLanding ? approvedShortCopy.journeyTitleSecond : copy.journeyTitleSecond}</span></h2></div>
              <div className="journey-copy">
                <p><strong>{copy.journeyMethodName}</strong>{copy.journeyMethodDescription}<strong>{copy.journeyChallengeName}</strong>{copy.journeyChallengeDescription}</p>
                <p>{copy.journeyPractice}</p>
                <p>{copy.journeySafety}</p>
                <p>{copy.journeyRepetition}</p>
                <p className="journey-footnote"><EmphasisText text={copy.journeyResearchFootnote}/></p>
                {!shortLanding && <p>{copy.journeyMeetings}</p>}
                {shortLanding && <p><ResearchLink label={copy.researchLinkLabel} arrow={copy.researchLinkArrow}/></p>}
              </div>
            </div>
            <div className="ribbon" aria-hidden="true">
              <svg viewBox="0 0 1080 154" preserveAspectRatio="none"><path className="ribbon-muted" d="M35 99C115 99 112 52 202 52 S291 106 369 106 454 58 536 58 622 89 714 89 801 50 884 50 966 80 1045 80"/><path className="ribbon-line" pathLength="1" d="M35 99C115 99 112 52 202 52 S291 106 369 106 454 58 536 58 622 89 714 89 801 50 884 50 966 80 1045 80"/><g><circle cx="35" cy="99" r="6"/><circle cx="202" cy="52" r="6"/><circle cx="369" cy="106" r="6"/><circle cx="536" cy="58" r="6"/><circle cx="714" cy="89" r="6"/><circle cx="884" cy="50" r="6"/><circle cx="1045" cy="80" r="6"/></g></svg>
              <ol><li>{copy.ribbonDay1}</li><li>{copy.ribbonDay2}</li><li>{copy.ribbonDay3}</li><li>{copy.ribbonDay4}</li><li>{copy.ribbonDay5}</li><li>{copy.ribbonDay6}</li><li>{copy.ribbonDay7}</li></ol>
            </div>
            <div className="journey-foot" data-reveal>{!shortLanding && <p>{copy.journeyClosing}</p>}<a href="#faq">{copy.journeyFaqLabel}<span aria-hidden="true">{copy.journeyFaqArrow}</span></a></div>
          </div>
        </section>

        {!shortLanding && silenceLevels}

        {!shortLanding && <section className="practice" id="practice" aria-labelledby="practice-title">
          <div className="frame practice-grid">
            <div className="practice-intro">
              <h2 id="practice-title">{copy.practiceTitle}</h2>
            </div>
            <div className="practice-stage">
              <div className="practice-swatch" aria-hidden="true"><svg viewBox="0 0 400 130" fill="none"><path d="M-15 98C74 98 88 28 166 28s95 70 158 70 73-27 101-27"/><path d="M-15 108C86 108 92 46 166 46s93 62 158 62 74-26 101-26"/><path d="M-15 118C92 118 99 64 166 64s91 54 158 54 75-25 101-25"/><circle cx="166" cy="28" r="5"/><circle cx="325" cy="98" r="4"/></svg></div>
              <p>{copy.practiceBody}</p>
            </div>
          </div>
        </section>}

        <section className="guide" aria-labelledby="guide-title">
          <div className="frame guide-grid">
            <div data-reveal><p className="label"><span className="pin"></span>{copy.guideEyebrow}</p><h2 id="guide-title">{copy.guideTitleFirst}<br /><span>{copy.guideTitleSecond}</span></h2></div>
            <div className="guide-copy" data-reveal><p>{copy.guideBody}</p><div className="guide-note"><span className="guide-mark" aria-hidden="true">{copy.guideInitial}</span><div><strong>{copy.guideName}</strong><p>{copy.guideRole}</p></div></div></div>
          </div>
        </section>

        {showIntroEvening ? (
        <section className="guide" id="intro-evening" aria-labelledby="intro-title">
          <div className="frame guide-grid">
            <div data-reveal>
              <p className="label"><span className="pin"></span>{copy.introEyebrow}</p>
              <h2 id="intro-title">{copy.introTitle}<br /><span>{copy.introDate}</span></h2>
            </div>
            <div className="guide-copy" data-reveal>
              <p>{copy.introBody}</p>
              <div className="guide-note">
                <a className="button primary" href={introWhatsAppUrl} target="_blank" rel="noopener noreferrer">{copy.introSignupLabel}<span aria-hidden="true">{copy.introSignupArrow}</span></a>
              </div>
            </div>
          </div>
        </section>
        ) : null}

        {!shortLanding && <section id="research" aria-labelledby="research-title" className="guide">
          <div className="frame guide-grid">
            <div data-reveal>
              <p className="label"><span className="pin"></span>{copy.researchEyebrow}</p>
              <h2 id="research-title">{copy.researchTitle}</h2>
            </div>
            <div className="guide-copy" data-reveal>
              <p>{copy.researchIntro}<strong>{copy.researchMethodName}</strong>{copy.researchClosing}</p>
              <p><a href="https://aharonyaircohen.github.io/breath-and-silence-site/" target="_blank" rel="noopener noreferrer">{copy.researchLinkLabel}<span aria-hidden="true">{copy.researchLinkArrow}</span></a></p>
            </div>
          </div>
        </section>}

        <section className="previous-results" id="previous-results" aria-labelledby="results-title">
          <div className="frame">
            <header className="results-intro" data-reveal>
              <p className="label"><span className="pin"></span>{copy.resultsEyebrow}</p>
              <h2 id="results-title">{copy.resultsTitle}</h2>
            </header>
            <article className="result-group" aria-labelledby="previous-immediate">
              <h3 id="previous-immediate">{copy.resultsImmediateTitle}</h3>
              <p className="result-count">{copy.resultsImmediateCount}</p>
              <ul className="result-legend" aria-hidden="true"><li className="result-opening">{copy.resultsImmediateBeforeLegend}</li><li className="result-ending">{copy.resultsImmediateAfterLegend}</li></ul>
              <ul className="result-measures">
              <li className="result-measure"><h4>{copy.resultsStressTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsStressBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="67" height="10" rx="1" /></svg><data value="6.7">{copy.resultsStressBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsStressAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="33" height="10" rx="1" /></svg><data value="3.3">{copy.resultsStressAfterValue}</data></dd></div></dl></li></ul>
            </article>
            <article className="result-group" aria-labelledby="previous-challenge">
              <h3 id="previous-challenge">{copy.resultsWeekTitle}</h3>
              <p className="result-count">{copy.resultsWeekCount}</p>
              <ul className="result-legend" aria-hidden="true"><li className="result-opening">{copy.resultsWeekBeforeLegend}</li><li className="result-ending">{copy.resultsWeekAfterLegend}</li></ul>
              <ul className="result-measures">
              <li className="result-measure"><h4>{copy.resultsCalmTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsCalmBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="62" height="10" rx="1" /></svg><data value="6.2">{copy.resultsCalmBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsCalmAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="85" height="10" rx="1" /></svg><data value="8.5">{copy.resultsCalmAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsEmotionalTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsEmotionalBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="70" height="10" rx="1" /></svg><data value="7">{copy.resultsEmotionalBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsEmotionalAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">{copy.resultsEmotionalAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsSleepTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsSleepBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="67" height="10" rx="1" /></svg><data value="6.7">{copy.resultsSleepBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsSleepAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="80" height="10" rx="1" /></svg><data value="8">{copy.resultsSleepAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsBodyComfortTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsBodyComfortBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="72" height="10" rx="1" /></svg><data value="7.2">{copy.resultsBodyComfortBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsBodyComfortAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">{copy.resultsBodyComfortAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsEnergyTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsEnergyBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="68" height="10" rx="1" /></svg><data value="6.8">{copy.resultsEnergyBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsEnergyAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">{copy.resultsEnergyAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsClarityTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsClarityBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="68" height="10" rx="1" /></svg><data value="6.8">{copy.resultsClarityBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsClarityAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="82" height="10" rx="1" /></svg><data value="8.2">{copy.resultsClarityAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsBreathTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsBreathBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="70" height="10" rx="1" /></svg><data value="7">{copy.resultsBreathBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsBreathAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">{copy.resultsBreathAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsFocusTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsFocusBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="70" height="10" rx="1" /></svg><data value="7">{copy.resultsFocusBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsFocusAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="82" height="10" rx="1" /></svg><data value="8.2">{copy.resultsFocusAfterValue}</data></dd></div></dl></li>
              <li className="result-measure"><h4>{copy.resultsPhysicalTitle}</h4><dl><div className="result-bar"><dt className="result-sr">{copy.resultsPhysicalBeforeLabel}</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="76" height="10" rx="1" /></svg><data value="7.6">{copy.resultsPhysicalBeforeValue}</data></dd></div><div className="result-bar"><dt className="result-sr">{copy.resultsPhysicalAfterLabel}</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="78" height="10" rx="1" /></svg><data value="7.8">{copy.resultsPhysicalAfterValue}</data></dd></div></dl></li></ul>
              <p className="result-note">{copy.resultsPhysicalNote}</p>
            </article>
            <p className="results-source"><a href="https://aharonyaircohen.github.io/breath-and-silence-site/results/" target="_blank" rel="noopener noreferrer">{copy.resultsSourceLabel}<span aria-hidden="true">{copy.resultsSourceArrow}</span></a></p>
          </div>
        </section>

        {shortLanding && <Testimonials/>}

        <section className="faq" id="faq" aria-labelledby="faq-title">
          <div className="frame faq-grid">
            <div data-reveal><p className="label"><span className="pin"></span>{copy.faqEyebrow}</p><h2 id="faq-title">{copy.faqTitleFirst}<br /><span>{copy.faqTitleSecond}</span></h2></div>
            <div className="faq-list">
              <details><summary>{copy.faqExperienceQuestion}</summary>{shortLanding ? <p>{copy.faqExperienceAnswer.replace(", ואפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע", "")}</p> : <p>{copy.faqExperienceAnswer}</p>}</details>
              <details><summary>{copy.faqLiveQuestion}</summary><p>{copy.faqLiveAnswer}</p></details>
              <details><summary>{copy.faqFollowingDayQuestion}</summary><p>{shortLanding ? approvedShortCopy.faqFollowingDayAnswer : copy.faqFollowingDayAnswer}</p></details>
              <details><summary>{copy.faqStopQuestion}</summary><p>{copy.faqStopAnswer}</p></details>
              <details><summary>{copy.faqDatesQuestion}</summary><p>{shortLanding ? bindMasaCancellationPolicy(approvedShortCopy.faqDatesAnswer) : registrationSummary}</p></details>
            </div>
          </div>
        </section>

        {!shortLanding && overview}
        <section className="details" id="details" aria-labelledby="details-title">
          <div className="frame close-grid">
            <div data-reveal>{!shortLanding && <p className="label"><span className="pin"></span>{copy.detailsEyebrow}</p>}<h2 id="details-title">{copy.detailsTitleFirst}<em>{copy.detailsTitleSecond}</em></h2><p>{copy.detailsBody}</p></div>
            <div className="status" data-reveal>
              {shortLanding && <p className="registration-note">{meetingTime}</p>}
              {interest ? (
                <>
                  <span className="badge"><span className="pin"></span>{masaCopy.badge}</span>
                  <p className="registration-note" id="details-waitlist-note">{masaCopy.note}</p>
                  {interestCta && <a className="button primary waitlist-action" href={interestCta} aria-describedby="details-waitlist-note">{masaCopy.cardCta}</a>}
                </>
              ) : registrationOpen ? (
                <>
                  <span className="badge"><span className="pin"></span>{copy.detailsOpenBadge}</span>
                  {screeningEnabled ? <span className="save-spot-with-price screening-signup"><a className="button primary save-spot" href={screeningPath} aria-describedby="details-registration-note">{copy.detailsScreeningSignupLabel}<span aria-hidden="true">{copy.detailsScreeningSignupArrow}</span></a><span className="cta-price">{copy.priceLabel}</span></span> : <span className="save-spot-with-price"><a className="button primary save-spot" href="/courses/masa-banishima/consent" aria-describedby="details-registration-note">{copy.detailsConsentSignupLabel}<span aria-hidden="true">{copy.detailsConsentSignupArrow}</span></a><span className="cta-price">{copy.priceLabel}</span></span>}
                  <p className="registration-note" id="details-registration-note">{registrationSummary}</p>
                </>
              ) : (
                <>
                  <span className="badge"><span className="pin"></span>{copy.detailsClosedBadge}</span>
                  <p>{copy.detailsClosedBody}</p>
                </>
              )}
              <div className="share-panel" aria-labelledby="share-title">
                <p id="share-title" className="share-title">{copy.shareTitle}</p>
                <div className="share-actions" role="group" aria-label={copy.shareGroupLabel}>
                  <a className="share-action share-whatsapp" data-whatsapp href={shareWhatsApp} target="_blank" rel="noopener noreferrer">{copy.shareWhatsAppLabel}<span aria-hidden="true">{copy.shareWhatsAppArrow}</span></a>
                  <button className="share-action" type="button" hidden data-native-share>{copy.shareNativeLabel}<span aria-hidden="true">{copy.shareNativeArrow}</span></button>
                  <button className="share-action" type="button" hidden data-copy>{copy.shareCopyLabel}<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button>
                </div>
                <input className="share-field" hidden type="url" readOnly aria-label={copy.shareManualLabel} data-link />
                <p className="copy-status" role="status" data-copy-status></p>
              </div></div>
          </div>
        </section>
      </main>
      <div className="footer"><div className="frame"><a className="brand" href="#top"><img src="/courses/masa-banishima/mark.svg" width="30" height="30" alt="" />{copy.footerName}</a><small>{copy.footerSafety}</small><a className="backtop" href="#top">{copy.footerTopLabel}<span aria-hidden="true">{copy.footerTopArrow}</span></a></div></div>
  </>
}
