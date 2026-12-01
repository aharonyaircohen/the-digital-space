import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import { googleConfig, learnerReturn } from '../../../auth/google-config'
import { appEnvironment } from '../../../staging/environment'
import { AuthCard } from '../_components/auth-card'
import { authCopy, loginView } from '../_components/auth-notices'
import { PortalFrame } from '../_components/portal-frame'
import { LoginForm } from '../_components/session-actions'
import { googleDeniedCookie, verifyDeniedValue } from '../../../auth/google-tokens'

export const metadata: Metadata = { title: 'כניסה' }

export default async function LoginPage({searchParams}: {searchParams: Promise<{next?: string; notice?: string}>}) {
  const {next, notice} = await searchParams
  const requested = learnerReturn(next)
  const cookieStore = await cookies()
  const deniedCookie = cookieStore.get(googleDeniedCookie)
  let maskedEmail: string | null = null
  if (deniedCookie && notice === 'google_denied') {
    const cfg = googleConfig()
    if (cfg) {
      maskedEmail = verifyDeniedValue(deniedCookie.value, cfg.clientSecret)
    }
  }
  const view = loginView({
    notice,
    google: Boolean(googleConfig()),
    passwordAllowed: appEnvironment() !== 'production',
    maskedEmail,
  })
  const primaryNotice = view.notice ?? view.unavailableNotice
  const secondaryNotice = view.notice && view.unavailableNotice ? view.unavailableNotice : null
  return <PortalFrame centered>
    <AuthCard title={view.title} subtitle={view.subtitle} notice={primaryNotice} secondaryNotice={secondaryNotice} isDenied={view.isDenied}>
      {view.google && <form method="post" action={'/auth/google/attempt?next=' + encodeURIComponent(requested)}>
        <Button variant="contained" type="submit" fullWidth>{view.isDenied ? authCopy.googleButtonDenied : authCopy.googleButton}</Button>
      </form>}
      {view.password && <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 'var(--r-md)' }}>
        <LoginForm destination={requested} />
      </Paper>}
    </AuthCard>
  </PortalFrame>
}