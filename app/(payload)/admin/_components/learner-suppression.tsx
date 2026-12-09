'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

type Active = {id: number; email: string; reason: string; note: string | null}

const reasons = [
  {value: 'manual', label: 'ידני'},
  {value: 'hard_bounce', label: 'חזרה קשה'},
  {value: 'complaint', label: 'תלונת ספאם'},
  {value: 'invalid', label: 'כתובת לא תקינה'},
] as const

export function LearnerSuppression() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const email = useFormFields(([fields]) => String(fields.email?.value ?? ''))
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [row, setRow] = useState<Active | null>(null)
  const [reason, setReason] = useState('manual')
  const [note, setNote] = useState('')
  const [clearNote, setClearNote] = useState('')
  const [checked, setChecked] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  if (!id || user?.role !== 'admin' || user.disabled || !email) return null

  async function load(force = false) {
    if (busy || (loaded && !force)) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/admin/api/email-suppression-lookup?email=${encodeURIComponent(email)}`, {cache: 'no-store'})
      if (!response.ok) throw new Error('lookup failed')
      const data = await response.json() as {suppressed: boolean; row: Active | null}
      setRow(data.suppressed ? data.row : null)
      setLoaded(true)
    } catch {
      setError('טעינת מצב החסימה נכשלה.')
    } finally {
      setBusy(false)
    }
  }

  async function add() {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/admin/api/email-suppression-add', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({email, reason, note: note.trim() || undefined}),
      })
      const payload = await response.json() as {errors?: {message?: string}[]; row?: Active}
      if (!response.ok) throw new Error(payload.errors?.[0]?.message || 'add failed')
      setRow(payload.row ?? null)
      setMessage('הכתובת נוספה לרשימת החסימה.')
      setNote('')
    } catch (caught) {
      setError(caught instanceof Error && caught.message && caught.message !== 'add failed'
        ? caught.message
        : 'לא ניתן להוסיף את הכתובת לרשימה.')
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    if (!row) return
    if (row.reason === 'complaint' && !checked) {
      setError('יש לאשר את הסרת החסימה בעקבות תלונת ספאם.')
      return
    }
    if (!window.confirm('להסיר את הכתובת מרשימת החסימה?')) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/admin/api/email-suppression-clear', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id: row.id, confirm: row.reason === 'complaint' ? '1' : undefined, note: clearNote.trim() || undefined}),
      })
      const payload = await response.json() as {errors?: {message?: string}[]}
      if (!response.ok) throw new Error(payload.errors?.[0]?.message || 'clear failed')
      setRow(null)
      setChecked(false)
      setClearNote('')
      setMessage('החסימה הוסרה.')
    } catch (caught) {
      setError(caught instanceof Error && caught.message && caught.message !== 'clear failed'
        ? caught.message
        : 'לא ניתן להסיר את החסימה כרגע.')
    } finally {
      setBusy(false)
    }
  }

  return <section dir="rtl" style={{display: 'grid', gap: 8, marginBlock: '1rem', padding: '1rem', border: '1px solid var(--admin-border)', borderRadius: 6}}
    onFocus={() => void load()}>
    <h3 style={{margin: 0}}>חסימת מייל גלובלית</h3>
    <p style={{margin: 0, fontSize: 13}}>כתובת ברשימה לא תקבל מייל מהמערכת (מיילי קורס ודיוור).</p>
    {!loaded && <button type="button" onClick={() => void load(true)} disabled={busy}>בדיקת מצב החסימה</button>}
    {row && <>
      <p style={{margin: 0}}><strong>כתובת זו חסומה לשליחה</strong> ({reasons.find(item => item.value === row.reason)?.label || row.reason}{row.note ? ` — ${row.note}` : ''})</p>
      {row.reason === 'complaint' && <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
        <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} disabled={busy} />
        אני מאשר/ת להסיר חסימה שהתווספה בעקבות תלונת ספאם
      </label>}
      <label style={{display: 'grid', gap: 4}}>הערת הסרה
        <input value={clearNote} onChange={event => setClearNote(event.target.value)} disabled={busy} />
      </label>
      <button type="button" onClick={() => void clear()} disabled={busy || (row.reason === 'complaint' && !checked)}>הסרת חסימה</button>
    </>}
    {loaded && !row && <div style={{display: 'grid', gap: 8}}>
      <label style={{display: 'grid', gap: 4}}>סיבת חסימה
        <select value={reason} onChange={event => setReason(event.target.value)} disabled={busy}>
          {reasons.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label style={{display: 'grid', gap: 4}}>סיבה / הערה
        <input value={note} onChange={event => setNote(event.target.value)} disabled={busy} />
      </label>
      <button type="button" onClick={() => void add()} disabled={busy}>הוספה לרשימת החסימה</button>
    </div>}
    {message && <span role="status">{message}</span>}
    {error && <p role="alert" style={{margin: 0}}>{error}</p>}
  </section>
}
