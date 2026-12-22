'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

export function ClearEmailSuppression() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const reason = useFormFields(([fields]) => fields.reason?.value)
  const clearedAt = useFormFields(([fields]) => fields.clearedAt?.value)
  const [busy, setBusy] = useState(false)
  const [checked, setChecked] = useState(false)
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  if (!id || user?.role !== 'admin' || user.disabled || clearedAt) return null
  const complaint = reason === 'complaint'

  async function clear() {
    if (complaint && !checked) {
      setMessage('Confirm removal of suppression added after a spam complaint.')
      return
    }
    if (!window.confirm('Remove this address from the suppression list?')) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/admin/api/email-suppression-clear', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id, confirm: complaint ? '1' : undefined, note: note.trim() || undefined}),
      })
      const payload = await response.json() as {errors?: {message?: string}[]; status?: string}
      if (!response.ok) throw new Error(payload.errors?.[0]?.message || 'clear failed')
      window.location.reload()
    } catch (error) {
      setMessage(error instanceof Error && error.message && error.message !== 'clear failed'
        ? error.message
        : 'Could not remove suppression. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="ltr" style={{display: 'grid', gap: 8, margin: '16px 0'}}>
    {complaint && <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} disabled={busy} />
      I confirm removing suppression added after a spam complaint
    </label>}
    <label style={{display: 'grid', gap: 4}}>Removal note
      <input value={note} onChange={event => setNote(event.target.value)} disabled={busy} />
    </label>
    <div style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <button type="button" onClick={() => void clear()} disabled={busy || (complaint && !checked)}>Remove suppression</button>
      <span role="status">{message}</span>
    </div>
  </div>
}
