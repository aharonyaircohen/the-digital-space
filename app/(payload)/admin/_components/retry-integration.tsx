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
      if (status === 'failed') setMessage('האירוע עדיין נכשל. אפשר לבדוק את הגדרות הקורס ולנסות שוב.')
      else window.location.reload()
    } catch {
      setMessage('לא ניתן לנסות שוב כרגע.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="rtl">
    <button type="button" onClick={retry} disabled={busy}>{inbox ? 'עיבוד מחדש' : 'החזרה לתור המסירה'}</button>
    <span role="status">{message}</span>
  </div>
}

export function RequeueSkipped() {
  const {user} = useAuth()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (user?.role !== 'admin' || user.disabled) return null

  async function requeue() {
    if (!window.confirm('להחזיר לתור את כל האירועים שדולגו כש-Brevo לא הוגדר?')) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/admin/api/integration-retry?kind=skipped', {method: 'POST'})
      if (!response.ok) throw new Error('Retry unavailable')
      const {count} = await response.json()
      setMessage(`אירועים שהוחזרו לתור: ${count}. אפשר לרענן את הרשימה.`)
    } catch {
      setMessage('לא ניתן להחזיר את האירועים לתור כרגע.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="rtl">
    <button type="button" onClick={requeue} disabled={busy}>החזרה לתור של אירועים שדולגו עקב חוסר הגדרה</button>
    <span role="status">{message}</span>
  </div>
}
