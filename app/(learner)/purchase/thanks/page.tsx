import type { Metadata } from 'next'
import Button from '@mui/material/Button'
import NextLink from 'next/link'
import { googleConfig } from '../../../../auth/google-config'
import { AuthCard } from '../../_components/auth-card'
import { authCopy, thanksView } from '../../_components/auth-notices'
import { PortalFrame } from '../../_components/portal-frame'

export const metadata: Metadata = {title:'תודה על התשלום'}

export default function PurchaseThanks() {
  const view = thanksView(Boolean(googleConfig()))
  return <PortalFrame centered>
    <AuthCard title={view.title} subtitle={view.subtitle}>
      {view.google ? <form method="post" action="/auth/google/attempt">
        <Button variant="contained" type="submit" fullWidth>{authCopy.googleButton}</Button>
      </form> : <Button component={NextLink} href={view.loginHref} variant="contained" fullWidth>{authCopy.thanksFallback}</Button>}
    </AuthCard>
  </PortalFrame>
}
