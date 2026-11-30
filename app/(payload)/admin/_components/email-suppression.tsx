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
      setMessage('יש לאשר את הסרת החסימה בעקבות תלונת ספאם.')
      return
    }
    if (!window.confirm('להסיר את הכתובת מרשימת החסימה?')) return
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
        : 'לא ניתן להסיר את החסימה כרגע.')
    } finally {
      setBusy(false)
    }
  }

  return <div dir="rtl" style={{display: 'grid', gap: 8, margin: '16px 0'}}>
    {complaint && <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} disabled={busy} />
      אני מאשר/ת להסיר חסימה שהתווספה בעקבות תלונת ספאם
    </label>}
    <label style={{display: 'grid', gap: 4}}>הערת הסרה
      <input value={note} onChange={event => setNote(event.target.value)} disabled={busy} />
    </label>
    <div style={{display: 'flex', gap: 8, alignItems: 'center'}}>
      <button type="button" onClick={() => void clear()} disabled={busy || (complaint && !checked)}>הסרת חסימה</button>
      <span role="status">{message}</span>
    </div>
  </div>
}
