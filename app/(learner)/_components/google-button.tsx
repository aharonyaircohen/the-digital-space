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

export function GoogleButton({ clientID, next, loginURI, attemptPath = '/auth/google/attempt', learnerLoadingGuard = false }: { clientID: string; next: string; loginURI: string; attemptPath?: string; learnerLoadingGuard?: boolean }) {
  const target = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)
  const [expired, setExpired] = useState(false)
  const [revision, setRevision] = useState(0)
  const [buttonRendered, setButtonRendered] = useState(false)
  useEffect(() => {
    if (!learnerLoadingGuard || error || expired || buttonRendered) return
    const watchdog = window.setTimeout(() => setError(true), 12_000)
    return () => window.clearTimeout(watchdog)
  }, [learnerLoadingGuard, error, expired, buttonRendered])
  const learnerFailed = learnerLoadingGuard && error
  useEffect(() => {
    if (!ready || !target.current || learnerFailed) return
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
        if (learnerLoadingGuard) setButtonRendered(true)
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
  }, [clientID, next, loginURI, ready, revision, attemptPath, learnerLoadingGuard, learnerFailed])
  return <>
    <Script id="google-learner-sign-in" src="https://accounts.google.com/gsi/client?hl=he" strategy="afterInteractive"
      onReady={() => setReady(true)} onError={() => setError(true)} />
    {error && <Alert severity="warning" action={learnerLoadingGuard ?
      <Button type="button" onClick={() => window.location.reload()}>ניסיון נוסף</Button> : undefined
    }>הכניסה עם Google אינה זמינה כרגע. אפשר לרענן ולנסות שוב.</Alert>}
    {expired && !error && <Alert severity="info" action={
      <Button type="button" onClick={() => { setExpired(false); setButtonRendered(false); setRevision(value => value + 1) }}>
        רענון הכניסה
      </Button>
    }>הזמן לכניסה עם Google חלף.</Alert>}
    {learnerLoadingGuard && !buttonRendered && !error && !expired && <CircularProgress size={20} aria-label="טוען כניסה עם Google" />}
    <Box ref={target} hidden={error || expired} sx={{ minHeight: 40 }} aria-label="כניסה באמצעות Google">
      {!learnerLoadingGuard && !ready && <CircularProgress size={20} aria-label="טוען כניסה עם Google" />}
    </Box>
  </>
}
