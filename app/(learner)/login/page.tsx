import type { Metadata } from 'next'
import Alert from '@mui/material/Alert'
import { googlePilot, learnerReturn } from '../../../auth/google-config'
import { GoogleButton } from '../_components/google-button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
import { LoginForm } from '../_components/session-actions'

export const metadata: Metadata = { title: 'כניסה' }

export default async function LoginPage({searchParams}: {searchParams: Promise<{next?: string; notice?: string}>}) {
  const {next, notice} = await searchParams
  const requested = learnerReturn(next)
  const google = googlePilot()
  const message = notice === 'google_existing' ? 'כדי להפעיל את הכניסה עם Google לחשבון הקיים, יש לפנות לצוות.' :
    notice === 'google_not_enabled' ? 'החשבון שנבחר לא מורשה. אפשר לבחור חשבון Google אחר.' :
    notice === 'google_retry' ? 'הכניסה עם Google לא הושלמה. אפשר לנסות שוב.' : null
  return <PortalFrame>
    <Card variant="outlined" sx={{ maxWidth: 480, mx: 'auto' }}>
      <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
        <PageHeading title="כניסה ללימוד" subtitle={google ? 'יש לבחור את החשבון שאליו נשלחה ההזמנה לקורס.' : 'יש להשתמש בפרטי הכניסה שקיבלת מהצוות.'} />
        {google ? <>
          {message && <Alert severity="info" sx={{ mb: 2 }}>{message}</Alert>}
          <GoogleButton clientID={google.clientID} next={requested} loginURI={google.origin + '/auth/google/callback'} learnerLoadingGuard />
        </> : <LoginForm destination={requested} />}
      </CardContent>
    </Card>
  </PortalFrame>
}
