import {metadataForContent} from '../site/seo'
import {BuildShaMeta} from './build-sha-meta'
import {primaryMenuLinks} from '../site/navigation'
import {SiteChrome} from './(learner)/_components/site-shell'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import {NotFoundContent} from './(learner)/_components/not-found-content'
import './tokens.css'
import { ThemeInitScript } from './_theme/theme-init-script'
import { hasSessionCredentials } from './(learner)/_components/learner-credentials'
import { readLearnerAuth } from './(learner)/_components/learner-data'
import { isSignedInLearner } from './(learner)/_components/learner-role'
import { LearnerTheme } from './(learner)/_components/learner-theme'
import { PortalFrame } from './(learner)/_components/portal-frame'

export const metadata: Metadata = metadataForContent({path:'/', title:'העמוד לא נמצא', robots:{index:false,follow:false}})

async function optionalLearnerUser(requestHeaders: Headers) {
  // Unmatched URLs are usually anonymous; skip auth so the 404 does not depend
  // on Payload initialization or run the auth pipeline without a session.
  if (!hasSessionCredentials(requestHeaders)) return null
  try {
    const { user } = await readLearnerAuth()
    return user
  } catch {
    // A failing auth lookup must still render the public 404 as a guest page.
    return null
  }
}

// This app uses several root layouts via route groups, so the global 404 for
// unmatched URLs (experimental.globalNotFound) renders its own full document
// instead of nesting inside another layout's html/body.
export default async function GlobalNotFound() {
  const requestHeaders = await headers()
  const user = await optionalLearnerUser(requestHeaders)
  const signedIn = isSignedInLearner(user)
  return <html lang="he" dir="rtl" suppressHydrationWarning>
    <head>
      <BuildShaMeta />
      <ThemeInitScript />
    </head>
    <body>
      <LearnerTheme>
        <SiteChrome signedIn={signedIn} links={primaryMenuLinks} breadcrumbLinks={primaryMenuLinks}>
        <PortalFrame centered wide>
          <NotFoundContent title="העמוד לא נמצא" subtitle="ייתכן שהקישור שגוי או שהעמוד הועבר." href="/" label="לעמוד הבית" signedIn={signedIn}/>
        </PortalFrame>
        </SiteChrome>
      </LearnerTheme>
    </body>
  </html>
}
