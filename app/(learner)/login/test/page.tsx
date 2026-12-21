import {metadataForContent} from '../../../../site/seo'
import type { Metadata } from 'next'
import Paper from '@mui/material/Paper'
import { learnerReturn } from '../../../../auth/google-config'
import { AuthCard } from '../../_components/auth-card'
import { PortalFrame } from '../../_components/portal-frame'
import { LoginForm } from '../../_components/session-actions'

export const metadata: Metadata = metadataForContent({path: '/login/test', title: 'כניסת בדיקה', description: 'כניסה בסיסמה לחשבונות הבדיקה של הצוות בלבד.', robots: {index: false, follow: false}})

export default async function TestLoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams
  const requested = learnerReturn(next)
  return <PortalFrame centered>
    <AuthCard
      title="כניסת משתמש בדיקה"
      subtitle="כניסה בסיסמה לחשבונות הבדיקה של הצוות בלבד."
    >
      <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 'var(--r-md)' }}>
        <LoginForm destination={requested} endpoint="/auth/test-login" />
      </Paper>
    </AuthCard>
  </PortalFrame>
}