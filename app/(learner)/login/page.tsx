import type { Metadata } from 'next'
import Alert from '@mui/material/Alert'
import { googleConfig, learnerReturn } from '../../../auth/google-config'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import { appEnvironment } from '../../../staging/environment'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
import { LoginForm } from '../_components/session-actions'

export const metadata: Metadata = { title: 'כניסה' }

export default async function LoginPage({searchParams}: {searchParams: Promise<{next?: string; notice?: string}>}) {
  const {next, notice} = await searchParams
  const requested = learnerReturn(next)
  const google = googleConfig()
  const passwordAllowed = appEnvironment() !== 'production'
  const message = notice === 'google_denied' ? 'לא מצאנו הרשמה לכתובת הזו. אם שילמת עם כתובת אחרת, פנה אלינו ונעדכן.' :
    notice === 'google_retry' ? 'הכניסה עם Google לא הושלמה. אפשר לנסות שוב.' : null
  return <PortalFrame>
    <Card variant="outlined" sx={{ maxWidth: 480, mx: 'auto' }}>
      <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
        <PageHeading title="כניסה ללימוד" subtitle={google ? 'יש לבחור את החשבון שאליו נשלחה ההזמנה לקורס.' : passwordAllowed ? 'יש להשתמש בפרטי הכניסה שקיבלת מהצוות.' : undefined} />
        {message && <Alert severity="info" sx={{ mb: 2 }}>{message}</Alert>}
        <Stack spacing={2}>
          {google && <form method="post" action={'/auth/google/attempt?next=' + encodeURIComponent(requested)}>
            <Button variant="contained" type="submit" fullWidth>כניסה עם Google</Button>
          </form>}
          {passwordAllowed && <LoginForm destination={requested} />}
          {!google && !passwordAllowed && <Alert severity="info">הכניסה עם Google אינה זמינה כרגע.</Alert>}
        </Stack>
      </CardContent>
    </Card>
  </PortalFrame>
}
