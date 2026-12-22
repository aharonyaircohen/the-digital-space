'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'

type Active = {id: number; email: string; reason: string; note: string | null}

const reasons = [
  {value: 'manual', label: 'Manual'},
  {value: 'hard_bounce', label: 'Hard bounce'},
  {value: 'complaint', label: 'Spam complaint'},
  {value: 'invalid', label: 'Invalid email address'},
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
      setError('Could not load suppression status. Try again.')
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
      setMessage('The address was added to the suppression list.')
      setNote('')
    } catch (caught) {
      setError(caught instanceof Error && caught.message && caught.message !== 'add failed'
        ? caught.message
        : 'Could not add the address to the suppression list.')
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    if (!row) return
    if (row.reason === 'complaint' && !checked) {
      setError('Confirm removal of suppression added after a spam complaint.')
      return
    }
    if (!window.confirm('Remove this address from the suppression list?')) return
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
      setMessage('Suppression removed.')
    } catch (caught) {
      setError(caught instanceof Error && caught.message && caught.message !== 'clear failed'
        ? caught.message
        : 'Could not remove suppression. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <section dir="ltr" style={{display: 'grid', gap: 8, marginBlock: '1rem', padding: '1rem', border: '1px solid var(--admin-border)', borderRadius: 6}}
    onFocus={() => void load()}>
    <h3 style={{margin: 0}}>Global email suppression</h3>
    <p style={{margin: 0, fontSize: 13}}>Suppressed addresses receive no system email, including course and marketing email.</p>
    {!loaded && <button type="button" onClick={() => void load(true)} disabled={busy}>Check suppression status</button>}
    {row && <>
      <p style={{margin: 0}}><strong>This address is suppressed</strong> ({reasons.find(item => item.value === row.reason)?.label || row.reason}{row.note ? <> — <bdi data-admin-content="authored">{row.note}</bdi></> : ''})</p>
      {row.reason === 'complaint' && <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
        <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} disabled={busy} />
        I confirm removing suppression added after a spam complaint
      </label>}
      <label style={{display: 'grid', gap: 4}}>Removal note
        <input value={clearNote} onChange={event => setClearNote(event.target.value)} disabled={busy} />
      </label>
      <button type="button" onClick={() => void clear()} disabled={busy || (row.reason === 'complaint' && !checked)}>Remove suppression</button>
    </>}
    {loaded && !row && <div style={{display: 'grid', gap: 8}}>
      <label style={{display: 'grid', gap: 4}}>Suppression reason
        <select value={reason} onChange={event => setReason(event.target.value)} disabled={busy}>
          {reasons.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label style={{display: 'grid', gap: 4}}>Reason or note
        <input value={note} onChange={event => setNote(event.target.value)} disabled={busy} />
      </label>
      <button type="button" onClick={() => void add()} disabled={busy}>Add to suppression list</button>
    </div>}
    {message && <span role="status">{message}</span>}
    {error && <p role="alert" style={{margin: 0}}>{error}</p>}
  </section>
}
