import {publicPathIsVisible} from '../../../cms/public-routes'
import {isSignedInLearner} from '../../../site/learning-area'
import {systemViewer} from '../../../content/visibility'
import {headers} from 'next/headers'
import {learnerPrivatePreviewEnabled} from './preview-config'
import type {ReactNode} from 'react'
import {loadCatalogEntries, loadSiteMenu, sitePayload} from '../../../site/data'
import {loadLearnerNav, readLearnerAuth} from './learner-data'
import {SiteChrome} from './site-chrome'
export {SiteChrome} from './site-chrome'
import {accountNavLabel, accountPageHref} from './account-copy'

/** Shared site chrome; callers retain only their page-body layout. */
export async function SiteShell({children}: {children: ReactNode}) {
  const [menu, catalog, auth] = await Promise.all([loadSiteMenu('primary'), loadCatalogEntries(), readLearnerAuth()])
  const signedIn = isSignedInLearner(auth.user)
  const sampleAvailable = signedIn && learnerPrivatePreviewEnabled((await headers()).get('host'))
  const learner = signedIn ? await loadLearnerNav(systemViewer) : null
  const links = menu?.links.map(({href, label}) => ({href, label})) ?? []
  const breadcrumbLinks = [
    {href: '/courses', label: 'קורסים'},
    ...links.filter(link => !['/courses', '/courses/masa-banishima'].includes(link.href)),
    ...catalog.filter(entry => entry.href.split('#')[0] !== '/courses/masa-banishima').map(entry => ({href: entry.href.split('#')[0], label: entry.title})),
    ...(await publicPathIsVisible(await sitePayload(), '/courses/masa-banishima') ? [{href: '/courses/masa-banishima', label: 'מסע בנשימה'}] : []),
    {href: '/learn', label: 'הקורסים שלי'},
    {href: accountPageHref, label: accountNavLabel},
    ...(learner?.courses.map(course => ({href: `/learn/${course.id}`, label: course.title})) ?? []),
  ]
  return <SiteChrome signedIn={signedIn} user={learner?.user} courses={learner?.courses} sampleAvailable={sampleAvailable} links={links} breadcrumbLinks={breadcrumbLinks}>{children}</SiteChrome>
}
