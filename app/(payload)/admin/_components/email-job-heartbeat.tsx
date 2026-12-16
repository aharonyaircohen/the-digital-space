'use client'

import {useAuth} from '@payloadcms/ui'
import {useEffect, useState, useCallback} from 'react'
import {
  emailJobBannerText, emailJobBannerVisible, type EmailJobHeartbeatResult,
  emailJobRefreshTimer, emailJobCheckFailedText,
} from '../../../../admin/email-job-heartbeat'

const bannerStyle = {
  marginBlock: '1rem',
  padding: '1rem',
  border: '1px solid var(--admin-error)',
  borderRadius: 4,
  background: 'var(--admin-alert-surface)',
  color: 'var(--admin-alert-ink)',
} as const

const errorBannerStyle = {
  ...bannerStyle,
  border: '1px solid var(--admin-error)',
  background: 'var(--admin-alert-surface)',
  color: 'var(--admin-alert-ink)',
} as const

function fetchHeartbeat(signal: AbortSignal): Promise<EmailJobHeartbeatResult> {
  return fetch('/admin/api/email-job-heartbeat', {cache: 'no-store', signal})
    .then(response => {
      if (!response.ok) throw new Error('Unable to load email job heartbeat')
      return response.json() as Promise<EmailJobHeartbeatResult>
    })
}

export function EmailJobHeartbeatBanner() {
  const {user} = useAuth()
  const active = user?.role === 'admin' && !user.disabled
  const [lastRun, setLastRun] = useState<EmailJobHeartbeatResult['lastRun']>(null)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const result = await fetchHeartbeat(signal)
      if (!signal.aborted) {
        setLastRun(result.lastRun)
        setFailed(false)
      }
    } catch {
      if (!signal.aborted) setFailed(true)
    } finally {
      if (!signal.aborted) setLoaded(true)
    }
  }, [])

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const stopTimer = emailJobRefreshTimer(() => load(new AbortController().signal))
    queueMicrotask(() => load(controller.signal))
    return () => {
      controller.abort()
      stopTimer()
    }
  }, [active, load])

  if (!active) return null
  if (!loaded && !failed) return null
  if (failed) {
    return (
      <div dir="rtl" role="alert" style={errorBannerStyle}>
        {emailJobCheckFailedText}
      </div>
    )
  }
  if (!emailJobBannerVisible({lastRun})) return null
  return <div dir="rtl" role="alert" style={bannerStyle}>{emailJobBannerText({lastRun})}</div>
}
