'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

export function RetryIntegration() {
  const {user} = useAuth()
  const {id, collectionSlug} = useDocumentInfo()
  const status = useFormFields(([fields]) => fields.status?.value)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const inbox = collectionSlug === 'webhook-inbox'
  const allowed = inbox ? ['pending', 'failed'] : ['failed', 'dead', 'skipped_not_configured']
  if (!id || user?.role !== 'admin' || user.disabled || !allowed.includes(String(status))) return null

  async function retry() {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/admin/api/integration-retry?kind=${inbox ? 'inbox' : 'outbox'}&id=${id}`, {method: 'POST'})
      if (!response.ok) throw new Error('Retry unavailable')
      const {status} = await response.json()
      if (status === 'failed') setMessage('The event is still failing. Check the course settings and try again.')
      else window.location.reload()
    } catch {
      setMessage('Could not retry. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="ltr">
    <button type="button" onClick={retry} disabled={busy}>{inbox ? 'Reprocess' : 'Requeue for delivery'}</button>
    <span role="status">{message}</span>
  </div>
}

export function RequeueSkipped() {
  const {user} = useAuth()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (user?.role !== 'admin' || user.disabled) return null

  async function requeue() {
    if (!window.confirm('Requeue all events skipped because Brevo was not configured?')) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/admin/api/integration-retry?kind=skipped', {method: 'POST'})
      if (!response.ok) throw new Error('Retry unavailable')
      const {count} = await response.json()
      setMessage(`Events requeued: ${count}. Refresh the list to see changes.`)
    } catch {
      setMessage('Could not requeue events. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="ltr">
    <button type="button" onClick={requeue} disabled={busy}>Requeue events skipped because configuration was missing</button>
    <span role="status">{message}</span>
  </div>
}
