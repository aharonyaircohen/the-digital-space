import {pwaMetadata, pwaViewport} from '../../pwa/metadata'
import {InstallProvider} from '../../pwa/install-provider'
import {publicMetadataDefaults} from '../../site/seo'
import {BuildShaMeta} from '../build-sha-meta'
import {SiteShell} from '../(learner)/_components/site-shell'
import type { ReactNode } from 'react'
import '../tokens.css'
import { ThemeInitScript } from '../_theme/theme-init-script'
import { LearnerTheme } from '../(learner)/_components/learner-theme'

export const metadata = {...publicMetadataDefaults(), ...pwaMetadata}

export const viewport = pwaViewport

export default async function LandingLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="he" dir="rtl" suppressHydrationWarning>
      <head>
        <BuildShaMeta />
        <ThemeInitScript />
      </head>
      <body>
        <LearnerTheme><InstallProvider><SiteShell>{children}</SiteShell></InstallProvider></LearnerTheme>
      </body>
    </html>
  )
}
