import {systemViewer} from '../../../content/visibility'
import {headers} from 'next/headers'
import {learnerPrivatePreviewEnabled} from './preview-config'
import type {ReactNode} from 'react'
import {loadCatalogEntries, loadSiteMenu} from '../../../site/data'
import {loadLearnerNav, readLearnerAuth} from './learner-data'
import {SiteHeader} from './site-header'
import {SiteFooter} from './site-footer'
import {SiteBreadcrumbs} from './site-breadcrumbs'
import {accountNavLabel, accountPageHref} from './account-copy'

/** Shared site chrome; callers retain only their page-body layout. */
export async function SiteShell({children}: {children: ReactNode}) {
  const [menu, catalog, auth] = await Promise.all([loadSiteMenu('primary'), loadCatalogEntries(), readLearnerAuth()])
  const signedIn = Boolean(auth.user && auth.user.role === 'learner' && !auth.user.disabled)
  const sampleAvailable = signedIn && learnerPrivatePreviewEnabled((await headers()).get('host'))
  const learner = signedIn ? await loadLearnerNav(systemViewer) : null
  const links = menu?.links.map(({href, label}) => ({href, label})) ?? []
  const breadcrumbLinks = [
    {href: '/courses', label: 'קורסים'},
    ...links.filter(link => !['/courses', '/courses/masa-banishima'].includes(link.href)),
    ...catalog.filter(entry => entry.href.split('#')[0] !== '/courses/masa-banishima').map(entry => ({href: entry.href.split('#')[0], label: entry.title})),
    {href: '/courses/masa-banishima', label: 'מסע בנשימה'},
    {href: '/learn', label: 'הקורסים שלי'},
    {href: accountPageHref, label: accountNavLabel},
    ...(learner?.courses.map(course => ({href: `/learn/${course.id}`, label: course.title})) ?? []),
  ]
  return <>
    <SiteHeader signedIn={signedIn} user={learner?.user} courses={learner?.courses} sampleAvailable={sampleAvailable} links={links}/>
    <SiteBreadcrumbs links={breadcrumbLinks}/>
    {children}
    <SiteFooter/>
  </>
}
