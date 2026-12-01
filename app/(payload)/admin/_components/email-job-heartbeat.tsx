'use client'

import {useAuth} from '@payloadcms/ui'
import {useEffect, useState} from 'react'
import {
  emailJobBannerText, emailJobBannerVisible, type EmailJobHeartbeatResult,
} from '../../../../admin/email-job-heartbeat'

const bannerStyle = {
  marginBlock: '1rem',
  padding: '1rem',
  border: '1px solid #a4001d',
  borderRadius: 4,
  background: '#fdecef',
  color: '#7a0016',
} as const

export function EmailJobHeartbeatBanner() {
  const {user} = useAuth()
  const active = user?.role === 'admin' && !user.disabled
  const [lastRun, setLastRun] = useState<EmailJobHeartbeatResult['lastRun']>(null)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    fetch('/admin/api/email-job-heartbeat', {cache: 'no-store', signal: controller.signal})
      .then(response => {
        if (!response.ok) throw new Error('Unable to load email job heartbeat')
        return response.json() as Promise<EmailJobHeartbeatResult>
      })
      .then(result => { setLastRun(result.lastRun); setFailed(false) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true) })
    return () => controller.abort()
  }, [active])

  if (!active || !loaded || failed || !emailJobBannerVisible(lastRun)) return null
  return <div dir="rtl" role="alert" style={bannerStyle}>{emailJobBannerText(lastRun)}</div>
}
