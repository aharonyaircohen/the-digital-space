import {shortLandingEnabled} from './_components/short-landing-gate'
import {scheduleDateCopy} from '../../../../journey/schedule'
import {getPayload} from 'payload'
import config from '@payload-config'
import {publicCourse} from '../../../../waitlist/postgres'
import {activationReady} from '../../../../waitlist/policy'
import {PriceStages} from '../../../../waitlist/price-stages'
import {metadataForContent} from '../../../../site/seo'
import type {Metadata} from 'next'
import {landingAsset, landingDescription, landingTagline, landingTitle} from '../../../../landing/site'

export const dynamic = 'force-dynamic'
// Retain the legacy revalidation ceiling; published CMS reads run per request.
export const revalidate = 300

const socialMetadata = metadataForContent({path: '/courses/masa-banishima',
    title: `${landingTitle} | ${landingTagline}`, description: landingDescription,
    robots: {index: false, follow: false},
    image: {url: landingAsset('social-card.jpg'), width: 1200, height: 630,
      alt: 'מסע בנשימה — שבעה ערבים של נשימה ושקט. איור קווי בגוני ירוק וזהב על רקע כהה.'},
})

export const metadata: Metadata = {
  ...socialMetadata,
  openGraph: {...socialMetadata.openGraph, siteName: landingTitle},
  icons: {icon: landingAsset('mark.svg')},
}

import {notFound} from 'next/navigation'
import {CourseOverview} from '../../../../site/renderer'
import {JourneyBody} from './body'
import {SilenceLevels} from './_components/SilenceLevels'
import {silenceLevelsEnabled} from './_components/silence-levels-gate'
import {legacyCheckoutIsActive,legacyOffering} from '../../../../landing/lifecycle'
import {loadSiteJourney} from '../../../../site/data'
import {journeyCopy} from '../../../../site/journey'

export default async function MasaBanishimaLanding() {
  const shortLanding = shortLandingEnabled()
  const journey = await loadSiteJourney('masa-banishima')
  if (!journey) notFound()
  const offering=await legacyOffering()
  const sourceCopy=journeyCopy(journey.copy)
  const payload=await getPayload({config})
  const {rows:[schedule]}=await payload.db.pool.query("SELECT schedule_starts_at,schedule_time_zone FROM courses WHERE slug='masa-banishima'")
  const copy={...sourceCopy,faqAnnouncedDate:scheduleDateCopy(sourceCopy.faqAnnouncedDate,schedule?.schedule_starts_at?.toISOString(),schedule?.schedule_time_zone||'Asia/Jerusalem')}
  const registration = activationReady() ? await publicCourse((await getPayload({config})).db.pool,'masa-banishima') : null
  return <JourneyBody shortLanding={shortLanding} priceStages={<PriceStages stages={registration?.config.price_stages}/>} silenceLevels={!shortLanding && silenceLevelsEnabled() ? <SilenceLevels/> : undefined} offering={offering} checkoutActive={await legacyCheckoutIsActive()} copy={offering?{...copy,priceLabel:offering.priceLabel||''}:copy} overview={shortLanding ? undefined : <CourseOverview/>} />
}
