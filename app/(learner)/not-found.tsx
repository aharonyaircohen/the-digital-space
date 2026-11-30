import { PageHeading, PortalFrame } from './_components/portal-frame'
import { LearnerButton } from './_components/learner-link'

export default function NotFound() {
  return <PortalFrame>
    <PageHeading title="העמוד אינו זמין" subtitle="ייתכן שהקישור השתנה או שאין לך גישה לתוכן." />
    <LearnerButton href="/learn" variant="outlined" sx={{ minHeight: 44 }}>לקורסים שלי</LearnerButton>
  </PortalFrame>
}
