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
      ? 'Mark as sent? Only after finding the email in the Brevo sending log.'
      : checked || !unknown
        ? 'Resend?'
        : 'Resend without verified nondelivery? This is only allowed within 25 minutes of the first attempt, while Brevo still prevents duplicates.'
    if (!window.confirm(question)) return
    setBusy(true)
    setMessage('')
    try {
      const confirm = resolution === 'resend' && checked ? '&confirmNotDelivered=1' : ''
      const response = await fetch(`/admin/api/email-send-resolve?id=${id}&resolution=${resolution}${confirm}`, {method: 'POST'})
      if (response.status === 409) {
        setMessage('More than 25 minutes have passed since the first attempt. Verify nondelivery in the Brevo log, select the confirmation and try again.')
        return
      }
      if (!response.ok) throw new Error('unavailable')
      const {status} = await response.json()
      if (status === 'resolved') window.location.reload()
      else setMessage('Already resolved. Refresh the page.')
    } catch {
      setMessage('Could not update. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="ltr" style={{display: 'grid', gap: 8, margin: '16px 0'}}>
    {unknown && <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} disabled={busy} />
      I checked the Brevo sending log: this email was not delivered to the learner.
    </label>}
    <div style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <button type="button" onClick={() => resolve('sent')} disabled={busy}>Mark as sent (verified in Brevo)</button>
      <button type="button" onClick={() => resolve('resend')} disabled={busy}>Resend</button>
      <span role="status">{message}</span>
    </div>
  </div>
}
