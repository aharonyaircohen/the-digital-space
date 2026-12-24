'use client'

import { useRouter } from 'next/navigation'
import { useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useEffect, useState, type FormEvent } from 'react'

export function CreateLearner() {
  const router = useRouter()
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
      router.push('/admin/collections/users/' + doc.id)
    } catch {
      setError(true)
      setBusy(false)
    }
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)}>Create learner for Google sign-in</button>
  return <form dir="ltr" onSubmit={create}>
    <label>Name <input name="name" required maxLength={120} /></label>{' '}
    <label>Email <input name="email" type="email" required maxLength={254} dir="ltr" /></label>{' '}
    <button type="submit" disabled={busy}>Create learner</button>{' '}
    <button type="button" disabled={busy} onClick={() => { setOpen(false); setError(false) }}>Cancel</button>
    {error && <p role="alert">Could not create the learner. Check that the email address is valid and available.</p>}
  </form>
}

type Binding = {bound: boolean; boundAt: string | null}

export function GoogleBinding() {
  const {id} = useDocumentInfo()
  const role = useFormFields(([fields]) => fields.role?.value)
  return id && role === 'learner' ? <BindingControls key={id} endpoint={'/admin/api/users/' + id + '/google-binding'} /> : null
}

function BindingControls({endpoint}: {endpoint: string}) {
  const [binding, setBinding] = useState<Binding>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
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
    if (!window.confirm('Disconnect Google and end its active sessions?')) return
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

  return <div dir="ltr">
    {binding && <span>{binding.bound
      ? 'Google linked · ' + (binding.boundAt ? new Date(binding.boundAt).toLocaleString('en-GB') : 'Link date unknown')
      : 'Google not linked'}</span>}{' '}
    {binding?.bound && <button type="button" disabled={busy} onClick={unbind}>Disconnect Google</button>}
    {error && <p role="alert">Could not update the Google connection. Try again.</p>}
  </div>
}
