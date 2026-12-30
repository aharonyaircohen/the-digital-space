'use client'

import {MasaEmailGate} from './masa-email-gate'
import Link from 'next/link'
import {useAuth} from '@payloadcms/ui'
import {useCallback, useState, type FormEvent} from 'react'

type Preview = {
  key: string
  title: string
  trigger: string
  sendAt: string | null
  origin: string
  subject: string
  from: {name: string; email: string}
  replyTo: string | null
  ctaUrl: string | null
  unsubscribeUrl: string
  html: string
  text: string
  delivery?: 'ready' | 'held'
  heldReason?: string | null
}

type PreviewResponse = {
  status: number
  message?: string
  origin?: string
  courseId?: number
  courseTitle?: string
  source?: 'cms' | 'seed'
  from?: {name: string; email: string}
  replyTo?: string | null
  previews: Preview[]
}

const date = new Intl.DateTimeFormat('en-GB', {dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem'})

function formatDate(value: string | null) {
  if (!value) return '—'
  const parsed = new Date(value)
  return Number.isNaN(+parsed) ? value : date.format(parsed)
}

export function CourseEmailPreviewLink() {
  const {user} = useAuth()
  return user?.role === 'admin' && !user.disabled
    ? <p style={{margin: '1rem 0'}}><Link href="/admin/email-preview">Course email preview</Link></p>
    : null
}

/** Admin-only: renders the real outgoing copy with synthetic data. It never sends. */
export function CourseEmailPreviewView() {
  const {user} = useAuth()
  const admin = user?.role === 'admin' && !user.disabled
  const [course, setCourse] = useState('masa-banishima')
  const [origin, setOrigin] = useState('')
  const [result, setResult] = useState<PreviewResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async (event?: FormEvent) => {
    event?.preventDefault()
    if (!admin || busy) return
    setBusy(true)
    setError('')
    try {
      const params = new URLSearchParams()
      const value = course.trim()
      if (/^\d+$/.test(value)) params.set('courseId', value)
      else if (value) params.set('course', value)
      if (origin.trim()) params.set('origin', origin.trim())
      const response = await fetch(`/admin/api/email-course-preview?${params}`, {cache: 'no-store'})
      const body = await response.json() as PreviewResponse
      setResult(body)
      if (!response.ok) setError(body.message || 'Could not preview emails.')
    } catch {
      setResult(null)
      setError('Could not preview emails.')
    } finally {
      setBusy(false)
    }
  }, [admin, busy, course, origin])

  // A non-admin gets no page at all; the endpoint also rejects them with 403.
  if (!admin) return null

  return <main dir="ltr" style={{padding: '2rem', maxWidth: 1100, margin: '0 auto'}}>
    <h1>Course email preview</h1>
    <MasaEmailGate/>
    <p>Emails use sample data. No messages are sent, no send records are created and template statuses stay unchanged.</p>
    <form onSubmit={load} style={{display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', margin: '16px 0 24px'}}>
      <label style={{display: 'grid', gap: 4}}>
        Course (ID or slug)
        <input dir="ltr" value={course} onChange={event => setCourse(event.target.value)} style={{minWidth: 220}} />
      </label>
      <label style={{display: 'grid', gap: 4}}>
        Portal URL for links (optional)
        <input dir="ltr" value={origin} onChange={event => setOrigin(event.target.value)} placeholder="https://gameofcreation.tech" style={{minWidth: 280}} />
      </label>
      <button type="submit" disabled={busy}>{busy ? 'Loading…' : 'Show preview'}</button>
    </form>
    {error && <p role="alert" style={{color: 'var(--admin-error)'}}>{error}</p>}
    {result?.status === 200 && <>
      <p>
        Source: {result.source === 'cms' ? 'Course templates (including drafts)' : 'Repository samples'} ·
        Course: <bdi data-admin-content="authored">{result.courseTitle}</bdi> · Links: <span dir="ltr">{result.origin}</span>
      </p>
      <p style={{color: 'var(--admin-muted)'}}>
        From: <bdi data-admin-content="authored">{result.from?.name}</bdi> &lt;{result.from?.email}&gt; · reply-to: {result.replyTo ?? 'none'}
      </p>
      {result.previews.map(preview => (
        <details key={preview.key} style={{border: '1px solid var(--admin-border)', borderRadius: 8, padding: 12, margin: '0 0 12px'}}>
          <summary style={{cursor: 'pointer'}}><bdi data-admin-content="authored">{preview.title}</bdi> · <span dir="ltr">{preview.key}</span> · <bdi data-admin-content="authored">{preview.subject}</bdi></summary>
          {preview.delivery === 'held' && preview.heldReason?.trim() && <p role="note" style={{
            borderInlineStart: '3px solid', padding: 12, fontWeight: 600, overflowWrap: 'anywhere',
          }}>{preview.heldReason}</p>}
          <dl dir="ltr" style={{display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 12px', margin: '12px 0'}}>
            <dt>Subject</dt><dd style={{margin: 0}}><bdi data-admin-content="authored">{preview.subject}</bdi></dd>
            <dt>From</dt><dd style={{margin: 0}} dir="ltr">{preview.from.name} &lt;{preview.from.email}&gt;</dd>
            <dt>Reply-to</dt><dd style={{margin: 0}} dir="ltr">{preview.replyTo ?? 'none'}</dd>
            <dt>Send time</dt><dd style={{margin: 0}}>{formatDate(preview.sendAt)} ({preview.trigger === 'enrollment' ? 'On enrollment' : 'Scheduled'})</dd>
            {preview.ctaUrl && <><dt>Button URL</dt><dd style={{margin: 0}} dir="ltr"><a href={preview.ctaUrl} target="_blank" rel="noreferrer">{preview.ctaUrl}</a></dd></>}
            <dt>Unsubscribe URL</dt><dd style={{margin: 0}} dir="ltr">{preview.unsubscribeUrl}</dd>
          </dl>
          <pre data-admin-content="email" dir="auto" style={{whiteSpace: 'pre-wrap', fontFamily: 'inherit', background: 'var(--admin-preview-text-surface)', padding: 12, overflowX: 'auto'}}>{preview.text}</pre>
          <iframe title={`HTML preview of email ${preview.key}`} sandbox="" srcDoc={preview.html}
            style={{width: '100%', minHeight: 420, border: '1px solid var(--admin-border)', borderRadius: 8, background: 'var(--admin-preview-surface)'}} />
        </details>
      ))}
      {!result.previews.length && <p>No emails to display</p>}
    </>}
  </main>
}
