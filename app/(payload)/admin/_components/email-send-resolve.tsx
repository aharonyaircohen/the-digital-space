'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

export function EmailSendResolve() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const status = useFormFields(([fields]) => fields.status?.value)
  const deliveryUncertain = useFormFields(([fields]) => fields.deliveryUncertain?.value === true)
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(false)
  const [message, setMessage] = useState('')
  if (!id || user?.role !== 'admin' || user.disabled || !['unknown', 'dead'].includes(String(status))) return null
  const unknown = status === 'unknown' || deliveryUncertain

  async function resolve(resolution: 'sent' | 'resend') {
    const question = resolution === 'sent'
      ? 'לסמן כנשלח? רק אחרי שמצאת את המייל ביומן השליחה של Brevo.'
      : checked || !unknown
        ? 'לשלוח שוב?'
        : 'לשלוח שוב בלי אישור שלא נמסר? זה אפשרי רק ב־25 הדקות הראשונות אחרי הניסיון הראשון, כש־Brevo עוד מונע כפילות.'
    if (!window.confirm(question)) return
    setBusy(true)
    setMessage('')
    try {
      const confirm = resolution === 'resend' && checked ? '&confirmNotDelivered=1' : ''
      const response = await fetch(`/admin/api/email-send-resolve?id=${id}&resolution=${resolution}${confirm}`, {method: 'POST'})
      if (response.status === 409) {
        setMessage('עברו יותר מ־25 דקות מהניסיון הראשון. בדקו ביומן של Brevo שהמייל לא נמסר, סמנו את האישור ונסו שוב.')
        return
      }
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

  return <div dir="rtl" style={{display: 'grid', gap: 8, margin: '16px 0'}}>
    {unknown && <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} disabled={busy} />
      בדקתי ביומן השליחה של Brevo: המייל הזה לא נמסר ללומד.
    </label>}
    <div style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <button type="button" onClick={() => resolve('sent')} disabled={busy}>סימון כנשלח (אומת ב-Brevo)</button>
      <button type="button" onClick={() => resolve('resend')} disabled={busy}>שליחה מחדש</button>
      <span role="status">{message}</span>
    </div>
  </div>
}
