import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import Alert from '@mui/material/Alert'
import { requirePrivatePreview } from '../../_components/private-preview-access'
import { PortalFrame } from '../../_components/portal-frame'

export const metadata: Metadata = {
  title: 'תצוגה מקדימה',
  robots: { index: false, follow: false },
}

export default async function PrivatePreviewLayout({ children }: {children: ReactNode}) {
  await requirePrivatePreview()
  return <PortalFrame signedIn wide>
    <Alert severity="info" sx={{ mb: 2 }}>תצוגת דוגמה פרטית. הטקסט והאיור להמחשה בלבד.</Alert>
    {children}
  </PortalFrame>
}
