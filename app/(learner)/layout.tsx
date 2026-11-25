import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { LearnerTheme } from './_components/learner-theme'

export const metadata: Metadata = {
  title: { default: 'מרחב למידה', template: '%s | מרחב למידה' },
  description: 'אזור הלימוד והקורסים',
}

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="he" dir="rtl">
    <body><LearnerTheme>{children}</LearnerTheme></body>
  </html>
}
