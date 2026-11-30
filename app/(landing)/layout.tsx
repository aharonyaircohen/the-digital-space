import type { ReactNode } from 'react'
import InitColorSchemeScript from '@mui/material/InitColorSchemeScript'
import '../tokens.css'
import { LearnerTheme, themeModeStorageKey } from '../(learner)/_components/learner-theme'

export default async function LandingLayout({ children }: { children: ReactNode }) {
  // Landing always shows the theme preview (toggle) in production too
  const preview = true
  return (
    <html lang="he" dir="rtl" suppressHydrationWarning>
      <body>
        <InitColorSchemeScript attribute="data" defaultMode="system" modeStorageKey={themeModeStorageKey} />
        <LearnerTheme previewEnabled={preview}>{children}</LearnerTheme>
      </body>
    </html>
  )
}
