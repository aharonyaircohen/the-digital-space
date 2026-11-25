'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'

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

export function LogoutButton() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function logout() {
    if (busy) return
    setBusy(true)
    setError(false)
    try {
      const google = await fetch('/auth/google/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      if (!google.ok && google.status !== 404) throw new Error('Google logout failed')
      const response = await fetch('/api/users/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok && response.status !== 401) throw new Error('logout failed')
      window.location.replace('/login')
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return <>
    <Button variant="text" size="small" onClick={logout} disabled={busy}>יציאה</Button>
    {error && <Alert severity="error">היציאה לא הושלמה. כדאי לנסות שוב.</Alert>}
  </>
}
