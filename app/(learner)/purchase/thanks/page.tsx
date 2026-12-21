import {metadataForContent} from '../../../../site/seo'
import type { Metadata } from 'next'
import Button from '@mui/material/Button'
import { googleConfig } from '../../../../auth/google-config'
import { AuthCard } from '../../_components/auth-card'
import { authCopy, thanksView } from '../../_components/auth-notices'
import { PortalFrame } from '../../_components/portal-frame'
import { LearnerButton } from '../../_components/learner-link'

export const metadata: Metadata = metadataForContent({path: '/purchase/thanks', title: 'תודה על התשלום', robots: {index: false, follow: false}})

export default function PurchaseThanks() {
  const view = thanksView(Boolean(googleConfig()))
  return <PortalFrame centered>
    <AuthCard title={view.title} subtitle={view.subtitle}>
      {view.google ? <form method="post" action="/auth/google/attempt">
        <Button variant="contained" type="submit" fullWidth>{authCopy.googleButton}</Button>
      </form> : <LearnerButton href={view.loginHref} variant="contained" fullWidth>{authCopy.thanksFallback}</LearnerButton>}
    </AuthCard>
  </PortalFrame>
}
