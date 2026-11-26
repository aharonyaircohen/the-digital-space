'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import { logoutLearner } from '../../../auth/learner-logout'

export function LoginForm({ destination = "/learn" }: { destination?: string }) {
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setReady(true) }, [])
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/users/login', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(data.get('email') || '').trim(), password: data.get('password') }),
      })
      if (!response.ok) {
        setError(response.status >= 500 ? 'לא ניתן להתחבר כרגע. כדאי לנסות שוב.' : 'לא ניתן להתחבר. יש לבדוק את האימייל והסיסמה.')
        return
      }
      // Payload stores the authenticated session in its HttpOnly cookie.
      form.reset()
      window.location.replace(destination)
    } catch {
      setError('לא נוצר חיבור לשרת. כדאי לנסות שוב.')
    } finally {
      setBusy(false)
    }
  }

  return <Stack component="form" method="post" onSubmit={login} spacing={2}>
    <TextField label="כתובת אימייל" name="email" type="email" required fullWidth autoComplete="username" slotProps={{ htmlInput: { dir: 'ltr' } }} />
    <TextField label="סיסמה" name="password" type="password" required fullWidth autoComplete="current-password" slotProps={{ htmlInput: { dir: 'ltr' } }} />
    {error && <Alert severity="error">{error}</Alert>}
    <Button variant="contained" type="submit" size="large" disabled={!ready || busy}>
      {!ready ? 'מכינים את הכניסה…' : busy ? 'מתחברים…' : 'כניסה לאזור הלימוד'}
    </Button>
    <noscript>כדי להתחבר יש להפעיל JavaScript בדפדפן.</noscript>
  </Stack>
}

export function LogoutButton({ iconOnly = false, reauthenticate = false }: { iconOnly?: boolean; reauthenticate?: boolean } = {}) {
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => { setReady(true) }, [])
  async function logout() {
    if (!ready || busy) return
    setBusy(true)
    setError(false)
    try {
      await logoutLearner(path => fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store' }))
      window.location.replace('/login')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return <>
    <Button type="button" variant={reauthenticate ? 'outlined' : 'text'} size="small" onClick={logout} disabled={!ready || busy}
      aria-label={iconOnly ? 'יציאה' : undefined} title={iconOnly ? 'יציאה' : undefined}
      sx={iconOnly ? {minWidth: 44, minHeight: 44, p: 1} : reauthenticate ? {minHeight: 44} : undefined}>
      {iconOnly ? <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 17l5-5-5-5m5 5H3m9-9h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/></svg> : reauthenticate ? 'יציאה וחזרה לכניסה' : 'יציאה'}
    </Button>
    {error && <Alert severity="error">היציאה לא הושלמה. כדאי לנסות שוב.</Alert>}
  </>
}
