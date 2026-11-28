'use client'

import { useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useEffect, useState, type FormEvent } from 'react'

export function CreateLearner() {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError(false)
    try {
      const response = await fetch('/admin/api/users', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ role: 'learner', email: data.get('email'), name: data.get('name') }),
      })
      if (!response.ok) throw new Error('Could not create learner')
      const {doc} = await response.json()
      if (!Number.isSafeInteger(doc?.id)) throw new Error('Missing learner ID')
      window.location.assign('/admin/collections/users/' + doc.id)
    } catch {
      setError(true)
      setBusy(false)
    }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)}>יצירת לומד לכניסה עם Google</button>
  return <form dir="rtl" onSubmit={create}>
    <label>שם <input name="name" required maxLength={120} /></label>{' '}
    <label>אימייל <input name="email" type="email" required maxLength={254} dir="ltr" /></label>{' '}
    <button type="submit" disabled={busy}>יצירת לומד</button>{' '}
    <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(false) }}>ביטול</button>
    {error && <p role="alert">הלומד לא נוצר. יש לוודא שהאימייל תקין ופנוי.</p>}
  </form>
}

type Binding = {bound: boolean; boundAt: string | null}

export function GoogleBinding() {
  const {id} = useDocumentInfo()
  const role = useFormFields(([fields]) => fields.role?.value)
  const [binding, setBinding] = useState<Binding>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const endpoint = id && role === 'learner' ? '/admin/api/users/' + id + '/google-binding' : null

  useEffect(() => {
    if (!endpoint) return
    const controller = new AbortController()
    setBinding(undefined)
    setError(false)
    fetch(endpoint, {cache: 'no-store', signal: controller.signal})
      .then(response => {
        if (!response.ok) throw new Error('Could not read binding')
        return response.json()
      })
      .then(setBinding)
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [endpoint])

  async function unbind() {
    if (!endpoint || !window.confirm('לנתק את חשבון Google ולסיים את ההתחברויות הפעילות שלו?')) return
    setBusy(true)
    setError(false)
    try {
      const response = await fetch(endpoint, {method: 'POST'})
      if (!response.ok) throw new Error('Could not remove binding')
      setBinding(await response.json())
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  if (!endpoint) return null
  return <div dir="rtl">
    {binding && <span>{binding.bound
      ? 'Google מקושר · ' + (binding.boundAt ? new Date(binding.boundAt).toLocaleString('he-IL') : 'מועד הקישור לא ידוע')
      : 'Google לא מקושר'}</span>}{' '}
    {binding?.bound && <button type="button" disabled={busy} onClick={unbind}>ניתוק Google</button>}
    {error && <p role="alert">לא ניתן לעדכן את קישור Google כרגע.</p>}
  </div>
}
