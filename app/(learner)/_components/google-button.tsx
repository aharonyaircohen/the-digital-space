'use client'

import { useEffect, useRef, useState } from 'react'
import Script from 'next/script'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'

type GoogleAPI = {
  accounts: { id: {
    initialize(options: Record<string, unknown>): void
    renderButton(target: HTMLElement, options: Record<string, unknown>): void
  } }
}

export function GoogleButton({ clientID, next, loginURI, attemptPath = '/auth/google/attempt' }: { clientID: string; next: string; loginURI: string; attemptPath?: string }) {
  const target = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const [expired, setExpired] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!ready || !target.current) return
    const controller = new AbortController()
    const current = target.current
    // Inactive tabs can throttle timers; check actual elapsed age on visibility/focus.
    const freshUntil = Date.now() + 290_000
    const expireIfStale = () => {
      if (Date.now() < freshUntil) return
      current.replaceChildren()
      setExpired(true)
    }
    const expiry = window.setTimeout(expireIfStale, freshUntil - Date.now())
    window.addEventListener('focus', expireIfStale)
    document.addEventListener('visibilitychange', expireIfStale)
    ;(async () => {
      try {
        const response = await fetch(attemptPath, {method: 'POST', credentials: 'same-origin',
          headers: {'Content-Type': 'application/json'}, body: JSON.stringify({next}), signal: controller.signal})
        if (!response.ok) throw new Error('attempt unavailable')
        const {nonce} = await response.json()
        if (controller.signal.aborted || Date.now() >= freshUntil) return
        const api = (window as typeof window & { google?: GoogleAPI }).google?.accounts.id
        if (!api) throw new Error('Google unavailable')
        api.initialize({client_id: clientID, ux_mode: 'redirect', login_uri: loginURI, nonce, auto_select: false})
        current.replaceChildren()
        api.renderButton(current, {type: 'standard', text: 'continue_with', size: 'large', theme: 'outline', locale: 'he'})
      } catch {
        if (!controller.signal.aborted) setError(true)
      }
    })()
    return () => {
      controller.abort()
      window.clearTimeout(expiry)
      window.removeEventListener('focus', expireIfStale)
      document.removeEventListener('visibilitychange', expireIfStale)
      current.replaceChildren()
    }
  }, [clientID, next, loginURI, ready, revision, attemptPath])
  return <>
    <Script id="google-learner-sign-in" src="https://accounts.google.com/gsi/client?hl=he" strategy="afterInteractive"
      onReady={() => setReady(true)} onError={() => setError(true)} />
    {error && <Alert severity="warning">הכניסה עם Google אינה זמינה כרגע. אפשר לרענן ולנסות שוב.</Alert>}
    {expired && !error && <Alert severity="info" action={
      <Button type="button" onClick={() => { setExpired(false); setRevision(value => value + 1) }}>
        רענון הכניסה
      </Button>
    }>הזמן לכניסה עם Google חלף.</Alert>}
    <Box ref={target} hidden={error || expired} sx={{ minHeight: 40 }} aria-label="כניסה באמצעות Google">
      {!ready && <CircularProgress size={20} aria-label="טוען כניסה עם Google" />}
    </Box>
  </>
}
