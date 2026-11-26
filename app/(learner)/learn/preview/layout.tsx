import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import Typography from '@mui/material/Typography'
import { requirePrivatePreview } from '../../_components/private-preview-access'
import { PortalFrame } from '../../_components/portal-frame'

export const metadata: Metadata = {
  title: 'תצוגה מקדימה',
  robots: { index: false, follow: false },
}

export default async function PrivatePreviewLayout({ children }: {children: ReactNode}) {
  await requirePrivatePreview()
  return <PortalFrame signedIn wide>
    <Typography component="p" variant="body2" color="text.secondary" sx={{ mb: 2 }}>
      תצוגת דוגמה · נתונים סינתטיים
    </Typography>
    {children}
  </PortalFrame>
}
