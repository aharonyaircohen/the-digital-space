import { LearnerLink } from '../_components/learner-link'
import { manualTitle } from '../../../content/manual-system'
import { PageHeading, PortalFrame } from '../_components/portal-frame'

export const metadata = { title: 'מערכות' }

export default function Page() {
  return <PortalFrame publicPreview><PageHeading title="מערכות" /><LearnerLink href="/systems/manual-ro-vortex" sx={{ color: 'var(--on-night)', display: 'inline-flex', minHeight: 44, alignItems: 'center' }}>{manualTitle}</LearnerLink></PortalFrame>
}
