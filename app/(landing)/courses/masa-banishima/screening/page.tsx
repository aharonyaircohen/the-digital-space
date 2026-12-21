import {metadataForContent} from '../../../../../site/seo'
import GenericScreening from '../../[slug]/screening/page'
import {legacyOffering} from '../../../../../landing/lifecycle'
import {legacyCheckoutIsActive} from '../../../../../landing/lifecycle'
import type {Metadata} from 'next'
import {redirect} from 'next/navigation'
import {landingPath, landingTitle, isRegistrationOpen, isScreeningEnabled, readScreeningConfig, screeningSubmitPath} from '../../../../../landing/site'
import {ScreeningShell, ScreeningUnavailable} from './_components/screening-shell'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = metadataForContent({
  path: '/courses/masa-banishima/screening', title: `שאלון התאמה | ${landingTitle}`,
  robots: {index: false, follow: false},
})

const errorMessages = {
  answers: 'לא הצלחנו לקרוא את התשובות. נא למלא את השאלון מחדש.',
  unavailable: 'השאלון אינו זמין כרגע. נסו שוב מאוחר יותר.',
} as const

// Only the exact error codes this page knows are rendered. A lookup on an
// ordinary object would also resolve inherited keys such as "constructor".
function errorMessageFor(error: string | undefined) {
  if (error === 'answers' || error === 'unavailable') return errorMessages[error]
  return undefined
}

export default async function ScreeningPage({searchParams}: {searchParams: Promise<{error?: string}>}) {
  if(await legacyOffering()) return GenericScreening({params:Promise.resolve({slug:'masa-banishima'})})
  const {error} = await searchParams

  // Registration being closed keeps priority over the screening switch.
  if (!isRegistrationOpen() || !await legacyCheckoutIsActive()) {
    return <ScreeningShell title="לפני התשלום">
      <h1 id="screening-title">ההרשמה למחזור הבא תיפתח בקרוב</h1>
      <p className="consent-lead">ההרשמה למחזור הבא תיפתח בקרוב. המועד החדש יפורסם בקרוב.</p>
      <p><a href={landingPath}>חזרה לדף הקורס <span aria-hidden="true">↗</span></a></p>
    </ScreeningShell>
  }

  if (!isScreeningEnabled()) redirect(landingPath)

  const config = readScreeningConfig()
  if (!config || !process.env.PAYLOAD_SECRET) return <ScreeningUnavailable />

  const errorMessage = errorMessageFor(error)

  return <ScreeningShell>
    <h1 id="screening-title">שאלון התאמה</h1>
    {config.draft ? <p className="screening-draft" role="status">טיוטה — הנוסח ממתין לבדיקה משפטית ורפואית</p> : null}
    <p className="consent-lead screening-intro">{config.intro}</p>
    {errorMessage ? <p className="consent-error" role="alert">{errorMessage}</p> : null}
    <form method="post" action={screeningSubmitPath} className="screening-form">
      <input type="hidden" name="version" value={config.version} />
      {config.questions.map((question) => (
        <fieldset className="screening-question" key={question.id}>
          <legend>{question.text}</legend>
          <label className="screening-option">
            <input type="radio" name={`answer_${question.id}`} value="yes" required />
            <span>כן</span>
          </label>
          <label className="screening-option">
            <input type="radio" name={`answer_${question.id}`} value="no" required />
            <span>לא</span>
          </label>
        </fieldset>
      ))}
      <div className="screening-cta"><button className="button primary" type="submit">המשך <span aria-hidden="true">↗</span></button></div>
    </form>
  </ScreeningShell>
}
