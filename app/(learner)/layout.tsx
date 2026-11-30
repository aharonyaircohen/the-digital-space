import type { Metadata } from 'next'
import '../tokens.css'
import InitColorSchemeScript from '@mui/material/InitColorSchemeScript'
import type { ReactNode } from 'react'
import { LearnerTheme, themeModeStorageKey } from './_components/learner-theme'

export const metadata: Metadata = {
  title: { default: 'המרחב הדיגיטלי', template: '%s | המרחב הדיגיטלי' },
  description: 'אזור הלימוד והקורסים',
}

export default async function Layout({ children }: { children: ReactNode }) {
  return <html lang="he" dir="rtl" suppressHydrationWarning>
    <body>
      <InitColorSchemeScript attribute="data" defaultMode="system" modeStorageKey={themeModeStorageKey} />
      <LearnerTheme previewEnabled={true}>{children}</LearnerTheme>
    </body>
  </html>
}
