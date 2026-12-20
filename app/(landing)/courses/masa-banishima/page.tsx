import type {Metadata} from 'next'
import {landingAsset, landingCanonical, landingDescription, landingTagline, landingTitle} from '../../../../landing/site'

const canonical = landingCanonical()
const image = landingOriginAsset()

function landingOriginAsset() {
  return new URL(landingAsset('social-card.jpg'), canonical).href
}

export const dynamic = 'force-dynamic'
// Retain the legacy revalidation ceiling; published CMS reads run per request.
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

import {notFound} from 'next/navigation'
import {CourseOverview} from '../../../../site/renderer'
import {JourneyBody} from './body'
import {legacyCheckoutIsActive,legacyOffering} from '../../../../landing/lifecycle'
import {loadSiteJourney} from '../../../../site/data'
import {journeyCopy} from '../../../../site/journey'

export default async function MasaBanishimaLanding() {
  const journey = await loadSiteJourney('masa-banishima')
  if (!journey) notFound()
  const offering=await legacyOffering()
  const copy=journeyCopy(journey.copy)
  return <JourneyBody offering={offering} checkoutActive={await legacyCheckoutIsActive()} copy={offering?{...copy,priceLabel:offering.priceLabel||''}:copy} overview={<CourseOverview/>} />
}
