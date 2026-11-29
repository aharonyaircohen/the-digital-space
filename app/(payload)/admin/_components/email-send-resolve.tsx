'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

export function EmailSendResolve() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const status = useFormFields(([fields]) => fields.status?.value)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  if (!id || user?.role !== 'admin' || user.disabled || !['unknown', 'dead'].includes(String(status))) return null

  async function resolve(resolution: 'sent' | 'resend') {
    const question = resolution === 'sent'
      ? 'לסמן כנשלח? רק אחרי שמצאת את המייל ביומן השליחה של Brevo.'
      : 'לשלוח שוב? אם המייל כבר נשלח, הלומד יקבל אותו פעמיים (Brevo מונע כפילות רק בתוך 30 דקות).'
    if (!window.confirm(question)) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/admin/api/email-send-resolve?id=${id}&resolution=${resolution}`, {method: 'POST'})
      if (!response.ok) throw new Error('unavailable')
      const {status} = await response.json()
      if (status === 'resolved') window.location.reload()
      else setMessage('הרשומה כבר טופלה. אפשר לרענן את הדף.')
    } catch {
      setMessage('לא ניתן לעדכן כרגע.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="rtl" style={{display: 'flex', gap: 8, alignItems: 'center', margin: '16px 0'}}>
    <button type="button" onClick={() => resolve('sent')} disabled={busy}>סימון כנשלח (אומת ב-Brevo)</button>
    <button type="button" onClick={() => resolve('resend')} disabled={busy}>שליחה מחדש</button>
    <span role="status">{message}</span>
  </div>
}
