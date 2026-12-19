'use client'

import {usePathname} from 'next/navigation'
import Container from '@mui/material/Container'
import {BackTo} from './back-to'
import {breadcrumbParent} from './breadcrumb-parent'
import type {SiteHeaderLink} from './site-header'

/** A single parent link avoids repeating the page heading or scrolling a trail on mobile. */
export function SiteBreadcrumbs({links}: {links: SiteHeaderLink[]}) {
  const parent = breadcrumbParent(usePathname(), links)
  if (!parent) return null
  return <Container maxWidth="lg" data-site-breadcrumbs sx={{pt: 1, '& > nav': {mb: 0}}}>
    <BackTo href={parent.href}>{parent.label}</BackTo>
  </Container>
}
