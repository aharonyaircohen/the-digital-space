import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Button from '@mui/material/Button'
import InitColorSchemeScript from '@mui/material/InitColorSchemeScript'
import Stack from '@mui/material/Stack'
import './tokens.css'
import { isTdspaceStaging, localPreviewEnabled } from '../staging/environment'
import { hasSessionCredentials } from './(learner)/_components/learner-credentials'
import { readLearnerAuth } from './(learner)/_components/learner-data'
import { isSignedInLearner } from './(learner)/_components/learner-role'
import { LearnerTheme, themeModeStorageKey } from './(learner)/_components/learner-theme'
import { learnerPrivatePreviewEnabled } from './(learner)/_components/preview-config'
import { PageHeading, PortalFrame } from './(learner)/_components/portal-frame'

export const metadata: Metadata = {
  title: 'העמוד לא נמצא',
}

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
  const preview = (localPreviewEnabled() || isTdspaceStaging()) && learnerPrivatePreviewEnabled(requestHeaders.get('host'))
  const user = await optionalLearnerUser(requestHeaders)
  const signedIn = isSignedInLearner(user)
  return <html lang="he" dir="rtl" suppressHydrationWarning={preview}>
    <body>
      {preview && <InitColorSchemeScript attribute="data" defaultMode="system" modeStorageKey={themeModeStorageKey} />}
      <LearnerTheme previewEnabled={preview}>
        <PortalFrame signedIn={signedIn} centered>
          <PageHeading title="העמוד לא נמצא" subtitle="ייתכן שהקישור שגוי או שהעמוד הועבר." />
          <Stack direction="row" useFlexGap spacing={1.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Button href="/" variant="contained" sx={{ minHeight: 44 }}>לעמוד הבית</Button>
            {signedIn && <Button href="/learn" variant="outlined" sx={{ minHeight: 44 }}>לקורסים שלי</Button>}
          </Stack>
        </PortalFrame>
      </LearnerTheme>
    </body>
  </html>
}
