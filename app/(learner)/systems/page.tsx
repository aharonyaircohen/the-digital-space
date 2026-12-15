import { LearnerLink } from '../_components/learner-link'
import {loadSiteSystems, loadSiteMenu} from '../../../site/data'
import { PageHeading, PortalFrame } from '../_components/portal-frame'

export const metadata = { title: 'מערכות' }

export default async function Page() {
  const [systems, menu] = await Promise.all([loadSiteSystems(), loadSiteMenu('primary')])
  const title = menu?.links.find(link => link.href === '/systems')?.label || ''
  return <PortalFrame publicPreview><PageHeading title={title} /><>{systems.filter(system => system.href).map(system => <LearnerLink key={system.id} href={system.href!} sx={{ color: 'var(--on-night)', display: 'inline-flex', minHeight: 44, alignItems: 'center' }}>{system.title}</LearnerLink>)}</></PortalFrame>
}
