'use client'

import { useEffect } from 'react'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import { createRoot, type Root } from 'react-dom/client'
import { AccessNoticeCard, AuthCard } from '../app/(learner)/_components/auth-card'
import { authCopy, googleDeniedNotice } from '../app/(learner)/_components/auth-notices'
import { LoginForm, LogoutButton } from '../app/(learner)/_components/session-actions'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'

/** Synthetic auth states only: the real night card, its links, and a paper inset for the password form. */
function Fixture() {
  useEffect(() => {
    // Tag the real controls without adding test-only props to the production components.
    document.querySelector('a[href^="mailto:"]')?.setAttribute('data-testid', 'auth-help-link')
    document.querySelector('nav[aria-label="חזרה"] a')?.setAttribute('data-testid', 'auth-back-link')
    const reauthenticate = Array.from(document.querySelectorAll('button'))
      .find(button => (button.textContent || '').includes('יציאה וחזרה לכניסה'))
    reauthenticate?.setAttribute('data-testid', 'auth-reauthenticate-button')
    document.querySelector('input[name="password"]')?.setAttribute('data-testid', 'auth-password-input')
  }, [])

  return <LearnerTheme>
    <AuthCard title={authCopy.googleDeniedTitle} subtitle={authCopy.loginGoogleSubtitle} notice={googleDeniedNotice('ro***@gmail.com')} isDenied={true}>
      <form method="post" action="/auth/google/attempt">
        <Button data-testid="auth-google-button" variant="contained" type="submit" fullWidth>{authCopy.googleButtonDenied}</Button>
      </form>
      <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 'var(--r-md)' }}>
        <LoginForm destination="/learn" />
      </Paper>
    </AuthCard>
    <AccessNoticeCard><LogoutButton reauthenticate /></AccessNoticeCard>
  </LearnerTheme>
}

let root: Root | null = null

export function mount(container: HTMLElement) {
  root = createRoot(container)
  root.render(<Fixture />)
}

export function unmount() {
  root?.unmount()
  root = null
}
