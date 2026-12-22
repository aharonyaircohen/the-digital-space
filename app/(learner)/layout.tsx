import {pwaMetadata, pwaViewport} from '../../pwa/metadata'
import {InstallProvider} from '../../pwa/install-provider'
import {publicMetadataDefaults} from '../../site/seo'
import {BuildShaMeta} from '../build-sha-meta'
import {SiteShell} from './_components/site-shell'
import type { Metadata } from 'next'
import '../tokens.css'
import type { ReactNode } from 'react'
import { ThemeInitScript } from '../_theme/theme-init-script'
import { LearnerTheme } from './_components/learner-theme'

export const metadata: Metadata = {
  ...publicMetadataDefaults(),
  ...pwaMetadata,
  title: { default: 'המרחב הדיגיטלי', template: '%s | המרחב הדיגיטלי' },
  description: 'אזור הלימוד והקורסים',
}

export const viewport = pwaViewport

export default async function Layout({ children }: { children: ReactNode }) {
  return <html lang="he" dir="rtl" suppressHydrationWarning>
    <head>
      <BuildShaMeta />
      <ThemeInitScript />
    </head>
    <body>
      <LearnerTheme><InstallProvider><SiteShell>{children}</SiteShell></InstallProvider></LearnerTheme>
    </body>
  </html>
}
