import type {ReactNode} from 'react'

export default function LandingLayout({children}: {children: ReactNode}) {
  return <html lang="he" dir="rtl">
    <body>{children}</body>
  </html>
}
