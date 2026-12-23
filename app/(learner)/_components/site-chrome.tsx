import type {ComponentProps, ReactNode} from 'react'
import Box from '@mui/material/Box'
import {SiteHeader} from './site-header'
import {SiteFooter} from './site-footer'
import {SiteBreadcrumbs} from './site-breadcrumbs'

/** The standalone global 404 reuses the same chrome without making CMS availability a prerequisite. */
export function SiteChrome({children, breadcrumbLinks, ...header}: ComponentProps<typeof SiteHeader> & {
  children: ReactNode; breadcrumbLinks: {href: string; label: string}[]
}) {
  return <Box data-site-chrome sx={{
    display: 'contents',
    '@media (min-width: 1024px)': {
      '&:has([data-lesson-workspace] [data-lesson-player])': {
        height: '100dvh', display: 'grid', gridTemplateRows: 'auto auto minmax(0, 1fr) auto', overflow: 'hidden',
        // App Router's learn layout wraps the frame in RouteFade.
        '& > :has([data-lesson-workspace])': {minHeight: 0, display: 'flex', flexDirection: 'column'},
      },
    },
  }}>
    <SiteHeader {...header}/>
    <SiteBreadcrumbs links={breadcrumbLinks}/>
    {children}
    <SiteFooter/>
  </Box>
}
