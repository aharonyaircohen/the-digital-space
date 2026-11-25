import type { Metadata } from 'next'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
import { LoginForm } from '../_components/session-actions'

export const metadata: Metadata = { title: 'כניסה' }

export default function LoginPage() {
  return <PortalFrame>
    <Card variant="outlined" sx={{ maxWidth: 480, mx: 'auto' }}>
      <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
        <PageHeading eyebrow="אזור אישי" title="כניסה ללימוד" subtitle="יש להשתמש בפרטי הכניסה שקיבלת מהצוות." />
        <LoginForm />
      </CardContent>
    </Card>
  </PortalFrame>
}
