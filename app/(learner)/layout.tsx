import type { Metadata } from 'next'
import '../tokens.css'
import { headers } from 'next/headers'
import InitColorSchemeScript from '@mui/material/InitColorSchemeScript'
import type { ReactNode } from 'react'
import { LearnerTheme } from './_components/learner-theme'
import { isTdspaceStaging, localPreviewEnabled } from '../../staging/environment'
import { learnerPrivatePreviewEnabled } from './_components/preview-config'

const modeStorageKey = 'tdspace-preview-theme'

export const metadata: Metadata = {
  title: { default: 'המרחב הדיגיטלי', template: '%s | המרחב הדיגיטלי' },
  description: 'אזור הלימוד והקורסים',
}

export default async function Layout({ children }: { children: ReactNode }) {
  const preview = (localPreviewEnabled() || isTdspaceStaging()) && learnerPrivatePreviewEnabled((await headers()).get('host'))
  return <html lang="he" dir="rtl" suppressHydrationWarning={preview}>
    <body>
      {preview && <InitColorSchemeScript attribute="data" defaultMode="system" modeStorageKey={modeStorageKey} />}
      <LearnerTheme previewEnabled={preview}>{children}</LearnerTheme>
    </body>
  </html>
}
