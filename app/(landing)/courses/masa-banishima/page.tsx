/* eslint-disable @next/next/no-html-link-for-pages -- Full-page navigation preserves the independent landing layout. */
/* eslint-disable @next/next/no-img-element */
import type {Metadata} from 'next'
import {LandingExperience} from './_components/experience'
import {LandingNav} from './_components/LandingNav'
import {landingAsset, landingCanonical, landingDescription, landingPriceLabel, landingTagline, landingTitle, introWhatsAppUrl, isIntroEveningVisible, courseDatesAnnounced, isRegistrationOpen, isScreeningEnabled, screeningPath} from '../../../../landing/site'

const canonical = landingCanonical()
const image = landingOriginAsset()

function landingOriginAsset() {
  return new URL(landingAsset('social-card.jpg'), canonical).href
}

export const dynamic = 'force-static'
// Literal 300: Next.js requires a statically analyzable revalidate value.
export const revalidate = 300

export const metadata: Metadata = {
  title: {absolute: `${landingTitle} | ${landingTagline}`},
  description: landingDescription,
  robots: {index: false, follow: false},
  alternates: {canonical},
  icons: {icon: landingAsset('mark.svg')},
  openGraph: {
    type: 'website',
    locale: 'he_IL',
    siteName: landingTitle,
    title: landingTitle,
    description: 'אתגר מסע בנשימה: שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין. זו עבודת נשימה פעילה, לא הרפיה.',
    url: canonical,
    images: [{
      url: image,
      type: 'image/jpeg',
      width: 1200,
      height: 630,
      alt: 'מסע בנשימה — שבעה ערבים של נשימה ושקט. איור קווי בגוני ירוק וזהב על רקע כהה.',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: landingTitle,
    description: 'אתגר מסע בנשימה: שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין. זו עבודת נשימה פעילה, לא הרפיה.',
    images: [{url: image, alt: 'מסע בנשימה — שבעה ערבים של נשימה ושקט. איור קווי בגוני ירוק וזהב על רקע כהה.'}],
  },
}

export default function MasaBanishimaLanding() {
  const shareWhatsApp = 'https://wa.me/?text=' + encodeURIComponent(canonical)
  const showIntroEvening = courseDatesAnnounced && isIntroEveningVisible()
  // Evaluated at render (build and ISR), never cached in a module-level constant.
  const registrationOpen = isRegistrationOpen()
  const screeningEnabled = isScreeningEnabled()
  return <>
    <link rel="stylesheet" href={landingAsset('design.css')} />
    <LandingExperience />
    <a className="skip" href="#main">דילוג לתוכן</a>
      <span id="top" />
      <LandingNav />
      <main id="main" tabIndex={-1}>
        <section className="hero" aria-labelledby="title">
          <div className="frame hero-body">
            <div className="hero-copy">
              <p className="hero-name">מסע בנשימה</p>
              <div className="hero-questions">
                <p>מה אם השקט כבר נמצא שם, מתחת לרעש?</p>
                <p>מה אם הנשימה היא הדרך להיכנס אליו?</p>
              </div>
              <h1 id="title">כניסה לשקט דרך הנשימה</h1>
              <p className="hero-sub">אתגר מסע בנשימה: שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין.</p>
              <a className="button secondary" href="#details">לפרטי האתגר <span aria-hidden="true">↙</span></a>
              {registrationOpen ? (screeningEnabled ? <span className="save-spot-with-price screening-signup"><a className="button primary save-spot" href={screeningPath}>שמרו לי מקום <span aria-hidden="true">↗</span></a><span className="cta-price">{landingPriceLabel}</span></span> : <span className="save-spot-with-price"><a className="button primary save-spot" href="/courses/masa-banishima/consent">שמרו לי מקום <span aria-hidden="true">↗</span></a><span className="cta-price">{landingPriceLabel}</span></span>) : null}
              {showIntroEvening ? <a className="hero-intro-link" href="#intro-evening">עוד מתלבטים? בואו לערב המבוא החינמי <span aria-hidden="true">↙</span></a> : null}
            </div>
            <div className="hero-visual">
              <figure className="hero-art" aria-hidden="true">
                <div className="hero-orbit" data-drift>
                  <img src="/courses/masa-banishima/hero.svg" width="760" height="710" alt="" fetchPriority="high" />
                </div>
              </figure>
            </div>
          </div>
        </section>

        <section className="journey" id="journey" aria-labelledby="journey-title">
          <div className="frame">
            <div className="journey-head" data-reveal>
              <div><p className="label"><span className="pin"></span> המסגרת</p><h2 id="journey-title">שבעה ערבים.<br /><span>מסע אחד.</span></h2></div>
              <div className="journey-copy">
                <p><strong>דממה חיה</strong> היא שיטה של עבודת נשימה פעילה, מעמיקה, מדורגת ורציפה, שבניתי בשביל כניסה לשקט. <strong>אתגר מסע בנשימה</strong> הוא התהליך הראשון שלה: שבעה ערבים רצופים של מפגשים חיים.</p>
                <p>זו לא הרפיה. נושמים באופן פעיל ועוצמתי, בתהליך מדורג שנבנה ערב אחרי ערב, ובכל פעם נכנסים עמוק יותר. משם נכנסים לדממה, ובסוף חוזרים בהדרגה לשגרה.</p>
                <p>עבודה עוצמתית דורשת אחריות: כל משתתף עובד לפי הגבולות שלו, ואפשר להאט, לדלג על חלק או לעצור בכל רגע.</p>
                <p>למה שבעה ערבים ברצף? כי מפגש אחד לא מספיק. ראיתי שוב ושוב שהשקט שאחריו מתפוגג מהר. גם במחקרים על נשימה, ההשפעה הגופנית של תרגול אחד נמדדה בעיקר בזמן התרגול וקצת אחריו, ושינויים מחוץ לתרגול הופיעו רק אחרי תרגול חוזר, לאורך ימים ושבועות.* לכן כל ערב, שבוע שלם, נושמים עמוק ובעוצמה ונכנסים לדממה. ערב אחרי ערב, הגוף והראש לומדים להכיר את השקט.</p>
                <p className="journey-footnote">* המחקרים עוסקים בנשימה איטית ובמדיטציה, ולא בדקו את «דממה חיה» עצמה.</p>
                <p>נפגשים בכל ערב, עד שעה, בתרגול קבוצתי חי. ההסברים וההנחיה מתאימים גם למי שלא תרגל נשימה בעבר.</p>
              </div>
            </div>
            <div className="ribbon" aria-hidden="true">
              <svg viewBox="0 0 1080 154" preserveAspectRatio="none"><path className="ribbon-muted" d="M35 99C115 99 112 52 202 52 S291 106 369 106 454 58 536 58 622 89 714 89 801 50 884 50 966 80 1045 80"/><path className="ribbon-line" pathLength="1" d="M35 99C115 99 112 52 202 52 S291 106 369 106 454 58 536 58 622 89 714 89 801 50 884 50 966 80 1045 80"/><g><circle cx="35" cy="99" r="6"/><circle cx="202" cy="52" r="6"/><circle cx="369" cy="106" r="6"/><circle cx="536" cy="58" r="6"/><circle cx="714" cy="89" r="6"/><circle cx="884" cy="50" r="6"/><circle cx="1045" cy="80" r="6"/></g></svg>
              <ol><li>01</li><li>02</li><li>03</li><li>04</li><li>05</li><li>06</li><li>07</li></ol>
            </div>
            <div className="journey-foot" data-reveal><p>לא צריך להגיע רגוע כדי להתחיל.</p><a href="#faq">שאלות לפני שמתחילים <span aria-hidden="true">↙</span></a></div>
          </div>
        </section>

        <section className="practice" id="practice" aria-labelledby="practice-title">
          <div className="frame practice-grid">
            <div className="practice-intro">
              <h2 id="practice-title">מה עושים במפגשים?</h2>
            </div>
            <div className="practice-stage">
              <div className="practice-swatch" aria-hidden="true"><svg viewBox="0 0 400 130" fill="none"><path d="M-15 98C74 98 88 28 166 28s95 70 158 70 73-27 101-27"/><path d="M-15 108C86 108 92 46 166 46s93 62 158 62 74-26 101-26"/><path d="M-15 118C92 118 99 64 166 64s91 54 158 54 75-25 101-25"/><circle cx="166" cy="28" r="5"/><circle cx="325" cy="98" r="4"/></svg></div>
              <p>יאיר מסביר על עבודת הנשימה ומנחה תרגול קבוצתי בשידור חי אונליין, ואתם מתרגלים יחד איתו. זו עבודת נשימה פעילה ומעמיקה. אין צורך בניסיון קודם. עבודה עוצמתית דורשת אחריות: כל משתתף עובד לפי הגבולות שלו, ואפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע.</p>
            </div>
          </div>
        </section>

        <section className="guide" aria-labelledby="guide-title">
          <div className="frame guide-grid">
            <div data-reveal><p className="label"><span className="pin"></span> למי זה מתאים</p><h2 id="guide-title">גם אם זו<br /><span>הפעם הראשונה.</span></h2></div>
            <div className="guide-copy" data-reveal><p>אם הימים שלך עמוסים וקשה לך לעבור מהם לשקט, אפשר להתחיל כאן. זו עבודת נשימה פעילה ומעמיקה, לא הרפיה, ואין צורך בניסיון קודם. לא צריך להגיע עם ציפייה להרגיש משהו מסוים.</p><div className="guide-note"><span className="guide-mark" aria-hidden="true">י</span><div><strong>יאיר</strong><p>מנחה את שבעת המפגשים</p></div></div></div>
          </div>
        </section>

        {showIntroEvening ? (
        <section className="guide" id="intro-evening" aria-labelledby="intro-title">
          <div className="frame guide-grid">
            <div data-reveal>
              <p className="label"><span className="pin"></span> ערב מבוא</p>
              <h2 id="intro-title">ערב מבוא חינמי.<br /><span>ראשון 6.12, 20:00, בזום.</span></h2>
            </div>
            <div className="guide-copy" data-reveal>
              <p>מוזמנים לערב חינמי בזום, לטעום יחד את עבודת הנשימה, להכיר את יאיר, ולשאול שאלות. אין צורך ברישום מראש. קישור הזום ישותף בקבוצת הקהילה.</p>
              <div className="guide-note">
                <a className="button primary" href={introWhatsAppUrl} target="_blank" rel="noopener noreferrer">אני רוצה להגיע לערב המבוא <span aria-hidden="true">↗</span></a>
              </div>
            </div>
          </div>
        </section>
        ) : null}

        <section id="research" aria-labelledby="research-title" className="guide">
          <div className="frame guide-grid">
            <div data-reveal>
              <p className="label"><span className="pin"></span> מה אומר המחקר</p>
              <h2 id="research-title">מה אומר המחקר</h2>
            </div>
            <div className="guide-copy" data-reveal>
              <p>המחקרים שאספנו לא בדקו את <strong>דממה חיה</strong> עצמה, אבל הם נוגעים ברכיבים שלה.</p>
              <p><a href="https://aharonyaircohen.github.io/breath-and-silence-site/" target="_blank" rel="noopener noreferrer">לאתר המחקרים <span aria-hidden="true">↗</span></a></p>
            </div>
          </div>
        </section>

        <section className="previous-results" id="previous-results" aria-labelledby="results-title">
          <div className="frame">
            <header className="results-intro" data-reveal>
              <p className="label"><span className="pin"></span> תוצאות קודמות</p>
              <h2 id="results-title">מה דיווחו המשתתפים</h2>
            </header>
            <article className="result-group" aria-labelledby="previous-immediate">
              <h3 id="previous-immediate">מיד אחרי תרגול</h3>
              <p className="result-count">7 זוגות של דירוג לפני ואחרי תרגול</p>
              <ul className="result-legend" aria-hidden="true"><li className="result-opening">פתיחה</li><li className="result-ending">מיד בסיום התרגול</li></ul>
              <ul className="result-measures">
              <li className="result-measure"><h4>דירוג סטרס ממוצע</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="67" height="10" rx="1" /></svg><data value="6.7">6.7</data></dd></div><div className="result-bar"><dt className="result-sr">מיד בסיום התרגול</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="33" height="10" rx="1" /></svg><data value="3.3">3.3</data></dd></div></dl></li></ul>
            </article>
            <article className="result-group" aria-labelledby="previous-challenge">
              <h3 id="previous-challenge">אחרי שבוע האתגר</h3>
              <p className="result-count">סך הכול משתתפים: 6</p>
              <ul className="result-legend" aria-hidden="true"><li className="result-opening">פתיחה</li><li className="result-ending">יום עד יומיים אחרי האתגר</li></ul>
              <ul className="result-measures">
              <li className="result-measure"><h4>רוגע ושקט פנימי</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="62" height="10" rx="1" /></svg><data value="6.2">6.2</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="85" height="10" rx="1" /></svg><data value="8.5">8.5</data></dd></div></dl></li>
              <li className="result-measure"><h4>הרגשה רגשית</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="70" height="10" rx="1" /></svg><data value="7">7</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">8.3</data></dd></div></dl></li>
              <li className="result-measure"><h4>איכות השינה</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="67" height="10" rx="1" /></svg><data value="6.7">6.7</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="80" height="10" rx="1" /></svg><data value="8">8</data></dd></div></dl></li>
              <li className="result-measure"><h4>נינוחות בגוף</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="72" height="10" rx="1" /></svg><data value="7.2">7.2</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">8.3</data></dd></div></dl></li>
              <li className="result-measure"><h4>חיוניות ואנרגיה</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="68" height="10" rx="1" /></svg><data value="6.8">6.8</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">8.3</data></dd></div></dl></li>
              <li className="result-measure"><h4>בהירות מחשבתית</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="68" height="10" rx="1" /></svg><data value="6.8">6.8</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="82" height="10" rx="1" /></svg><data value="8.2">8.2</data></dd></div></dl></li>
              <li className="result-measure"><h4>נוחות הנשימה</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="70" height="10" rx="1" /></svg><data value="7">7</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="83" height="10" rx="1" /></svg><data value="8.3">8.3</data></dd></div></dl></li>
              <li className="result-measure"><h4>ריכוז</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="70" height="10" rx="1" /></svg><data value="7">7</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="82" height="10" rx="1" /></svg><data value="8.2">8.2</data></dd></div></dl></li>
              <li className="result-measure"><h4>הרגשה גופנית כללית</h4><dl><div className="result-bar"><dt className="result-sr">פתיחה</dt><dd className="result-opening" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="76" height="10" rx="1" /></svg><data value="7.6">7.6</data></dd></div><div className="result-bar"><dt className="result-sr">יום עד יומיים אחרי האתגר</dt><dd className="result-ending" dir="ltr"><svg aria-hidden="true" focusable="false" viewBox="0 0 100 10" preserveAspectRatio="none"><rect className="result-fill" width="78" height="10" rx="1" /></svg><data value="7.8">7.8</data></dd></div></dl></li></ul>
              <p className="result-note">בהרגשה גופנית כללית נכללו 5 משתתפים שענו בשני השאלונים.</p>
            </article>
            <p className="results-source"><a href="https://aharonyaircohen.github.io/breath-and-silence-site/results/" target="_blank" rel="noopener noreferrer">למקור: תוצאות דממה חיה <span aria-hidden="true">↗</span></a></p>
          </div>
        </section>

        <section className="faq" id="faq" aria-labelledby="faq-title">
          <div className="frame faq-grid">
            <div data-reveal><p className="label"><span className="pin"></span> לפני שמתחילים</p><h2 id="faq-title">שאלות<br /><span>נפוצות.</span></h2></div>
            <div className="faq-list">
              <details><summary>צריך ניסיון בנשימה או במדיטציה?</summary><p>לא. ההסברים מתחילים מהבסיס, ואפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע.</p></details>
              <details><summary>המפגשים מוקלטים או חיים?</summary><p>המפגשים מתקיימים בשידור חי אונליין. עדיין לא נקבע אם יהיו הקלטות.</p></details>
              <details><summary>מה מקבלים לתרגול ביום שאחרי?</summary><p>הסבר על שימוש בנשימה במהלך היום, כדי שתוכל לנסות לחזור אליה גם מחוץ למפגש. בשלב הזה התרגול בין הערבים מתמקד בנשימה בלבד.</p></details>
              <details><summary>מה אם אני רוצה לעצור באמצע?</summary><p>ההשתתפות לבחירתך. אפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע. אין חובה לעצום עיניים או לשתף משהו אישי.</p></details>
              <details><summary>מתי זה מתחיל וכמה זה עולה?</summary><p>{registrationOpen ? <>{courseDatesAnnounced ? <>ההרשמה פתוחה. המחיר {landingPriceLabel}, והמחזור מתחיל ביום שני 7.12 בשעה 21:00 (שעון ישראל). {screeningEnabled ? <>לחיצה על ״שמרו לי מקום״ מובילה לשאלון התאמה קצר. אם ניתן להמשיך, עוברים לאישור ולתשלום.</> : <>לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.</>}</> : <>ההרשמה פתוחה. המחיר {landingPriceLabel}. המועד החדש יפורסם בקרוב. {screeningEnabled ? <>לחיצה על ״שמרו לי מקום״ מובילה לשאלון התאמה קצר. אם ניתן להמשיך, עוברים לאישור ולתשלום.</> : <>לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.</>}</>}</> : <>ההרשמה למחזור הבא תיפתח בקרוב. המועד החדש יפורסם בקרוב.</>}</p></details>
            </div>
          </div>
        </section>

        <section className="details" id="details" aria-labelledby="details-title">
          <div className="frame close-grid">
            <div data-reveal><p className="label"><span className="pin"></span> המחזור השני</p><h2 id="details-title">מסע <em>בנשימה</em></h2><p>שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין, עם דרך להמשיך לתרגל גם למחרת.</p></div>
            <div className="status" data-reveal>
              {registrationOpen ? (
                <>
                  <span className="badge"><span className="pin"></span> ההרשמה פתוחה</span>
                  {screeningEnabled ? <p>לחיצה על ״שמרו לי מקום״ מובילה לשאלון התאמה קצר. אם ניתן להמשיך, עוברים לאישור ולתשלום.</p> : <p>לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.</p>}
                  {screeningEnabled ? <span className="save-spot-with-price screening-signup"><a className="button primary save-spot" href={screeningPath}>שמרו לי מקום <span aria-hidden="true">↗</span></a><span className="cta-price">{landingPriceLabel}</span></span> : <span className="save-spot-with-price"><a className="button primary save-spot" href="/courses/masa-banishima/consent">שמרו לי מקום <span aria-hidden="true">↗</span></a><span className="cta-price">{landingPriceLabel}</span></span>}
                </>
              ) : (
                <>
                  <span className="badge"><span className="pin"></span> ההרשמה למחזור הבא תיפתח בקרוב</span>
                  <p>ההרשמה למחזור הבא תיפתח בקרוב. המועד החדש יפורסם בקרוב.</p>
                </>
              )}
              <div className="share-panel" aria-labelledby="share-title">
                <p id="share-title" className="share-title">שתפו את מסע בנשימה</p>
                <div className="share-actions" role="group" aria-label="אפשרויות שיתוף">
                  <a className="share-action share-whatsapp" data-whatsapp href={shareWhatsApp} target="_blank" rel="noopener noreferrer">שיתוף בוואטסאפ <span aria-hidden="true">↗</span></a>
                  <button className="share-action" type="button" hidden data-native-share>אפשרויות שיתוף <span aria-hidden="true">↗</span></button>
                  <button className="share-action" type="button" hidden data-copy>העתקת קישור <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button>
                </div>
                <input className="share-field" hidden type="url" readOnly aria-label="קישור לדף להעתקה ידנית" data-link />
                <p className="copy-status" role="status" data-copy-status></p>
              </div></div>
          </div>
        </section>
      </main>
      <footer className="footer"><div className="frame"><a className="brand" href="#top"><img src="/courses/masa-banishima/mark.svg" width="30" height="30" alt="" />מסע בנשימה</a><small>עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.</small><a className="backtop" href="#top">לראש הדף <span aria-hidden="true">↑</span></a></div></footer>
  </>
}
