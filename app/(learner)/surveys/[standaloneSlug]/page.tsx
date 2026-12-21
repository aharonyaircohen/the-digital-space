import {metadataForContent} from '../../../../site/seo'
import {notFound} from 'next/navigation'
import {readPlacement} from '../../../../surveys/runtime'
import {learnerSession} from '../../_components/learner-data'
import {PortalFrame} from '../../_components/portal-frame'
import {PlacementSurveys} from '../../_components/placement-surveys'
export const dynamic='force-dynamic'
export default async function SurveyPage({params}: {params:Promise<{standaloneSlug:string}>}) {
  const {standaloneSlug}=await params
  const session=await learnerSession(`/surveys/${encodeURIComponent(standaloneSlug)}`)
  const survey=await readPlacement(session.payload.db.pool,session.user.id,{standaloneSlug})
  if(!survey)notFound()
  return <PortalFrame signedIn><PlacementSurveys surveys={[survey]} /></PortalFrame>
}

export const metadata = metadataForContent({path: '/learn', title: 'המרחב הדיגיטלי', robots: {index: false, follow: false}})
