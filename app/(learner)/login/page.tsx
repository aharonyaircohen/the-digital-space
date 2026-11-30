import type { Metadata } from 'next'
import Button from '@mui/material/Button'
import { googleConfig, learnerReturn } from '../../../auth/google-config'
import { appEnvironment } from '../../../staging/environment'
import { AuthCard } from '../_components/auth-card'
import { authCopy, loginView } from '../_components/auth-notices'
import { PortalFrame } from '../_components/portal-frame'
import { LoginForm } from '../_components/session-actions'

export const metadata: Metadata = { title: 'כניסה' }

export default async function LoginPage({searchParams}: {searchParams: Promise<{next?: string; notice?: string}>}) {
  const {next, notice} = await searchParams
  const requested = learnerReturn(next)
  const view = loginView({
    notice,
    google: Boolean(googleConfig()),
    passwordAllowed: appEnvironment() !== 'production',
  })
  return <PortalFrame centered>
    <AuthCard title={view.title} subtitle={view.subtitle} notice={view.notice ?? view.unavailableNotice}>
      {view.google && <form method="post" action={'/auth/google/attempt?next=' + encodeURIComponent(requested)}>
        <Button variant="contained" type="submit" fullWidth>{authCopy.googleButton}</Button>
      </form>}
      {view.password && <LoginForm destination={requested} />}
    </AuthCard>
  </PortalFrame>
}
