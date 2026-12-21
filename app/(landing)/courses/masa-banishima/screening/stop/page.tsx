import {metadataForContent} from '../../../../../../site/seo'
import GenericScreeningStop from '../../../[slug]/screening/stop/page'
import {legacyOffering} from '../../../../../../landing/lifecycle'
import {legacyCheckoutIsActive} from '../../../../../../landing/lifecycle'
import type {Metadata} from 'next'
import {redirect} from 'next/navigation'
import {coursePageHref, helpEmail, helpMailto} from '../../../../../(learner)/_components/auth-notices'
import {landingPath, landingTitle, isRegistrationOpen, isScreeningEnabled, readScreeningConfig} from '../../../../../../landing/site'
import {ScreeningShell, ScreeningUnavailable} from '../_components/screening-shell'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = metadataForContent({
  path: '/courses/masa-banishima/screening/stop', title: `המשך ההתאמה | ${landingTitle}`,
  robots: {index: false, follow: false},
})

export default async function ScreeningStopPage() {
  if(await legacyOffering()) return GenericScreeningStop({params:Promise.resolve({slug:'masa-banishima'})})
  if (!isRegistrationOpen() || !await legacyCheckoutIsActive()) redirect(landingPath)
  if (!isScreeningEnabled()) redirect(landingPath)

  const config = readScreeningConfig()
  if (!config || !process.env.PAYLOAD_SECRET) return <ScreeningUnavailable />

  return <ScreeningShell title="המשך ההתאמה">
    <h1 id="screening-title">{config.stopTitle}</h1>
    <p className="consent-lead screening-stop-body">{config.stopBody}</p>
    <p className="screening-links">
      <a href={helpMailto} dir="ltr">{helpEmail}</a>
      <a href={coursePageHref}>חזרה לדף הקורס <span aria-hidden="true">↗</span></a>
    </p>
  </ScreeningShell>
}
