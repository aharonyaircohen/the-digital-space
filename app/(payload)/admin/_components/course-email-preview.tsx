'use client'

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

const date = new Intl.DateTimeFormat('he-IL', {dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem'})

function formatDate(value: string | null) {
  if (!value) return '—'
  const parsed = new Date(value)
  return Number.isNaN(+parsed) ? value : date.format(parsed)
}

export function CourseEmailPreviewLink() {
  const {user} = useAuth()
  return user?.role === 'admin' && !user.disabled
    ? <p style={{margin: '1rem 0'}}><Link href="/admin/email-preview">תצוגה מקדימה של מיילי קורס</Link></p>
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
      if (!response.ok) setError(body.message || 'לא ניתן להציג את המיילים.')
    } catch {
      setResult(null)
      setError('לא ניתן להציג את המיילים.')
    } finally {
      setBusy(false)
    }
  }, [admin, busy, course, origin])

  // A non-admin gets no page at all; the endpoint also rejects them with 403.
  if (!admin) return null

  return <main dir="rtl" style={{padding: '2rem', maxWidth: 1100, margin: '0 auto'}}>
    <h1>תצוגה מקדימה של מיילי קורס</h1>
    <p>כל המיילים מוצגים כפי שיישלחו, עם נתוני דוגמה בלבד. לא נשלחת שום הודעה, לא נכתב יומן שליחות ומצב התבניות אינו משתנה.</p>
    <form onSubmit={load} style={{display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', margin: '16px 0 24px'}}>
      <label style={{display: 'grid', gap: 4}}>
        קורס (מזהה או slug)
        <input dir="ltr" value={course} onChange={event => setCourse(event.target.value)} style={{minWidth: 220}} />
      </label>
      <label style={{display: 'grid', gap: 4}}>
        כתובת הפורטל לקישורים (אופציונלי)
        <input dir="ltr" value={origin} onChange={event => setOrigin(event.target.value)} placeholder="https://gameofcreation.tech" style={{minWidth: 280}} />
      </label>
      <button type="submit" disabled={busy}>{busy ? 'טוען…' : 'הצג תצוגה מקדימה'}</button>
    </form>
    {error && <p role="alert" style={{color: 'var(--admin-error)'}}>{error}</p>}
    {result?.status === 200 && <>
      <p>
        מקור: {result.source === 'cms' ? 'תבניות הקורס (כולל טיוטות)' : 'טקסטי המדגם שבמאגר הקוד'} ·
        קורס: {result.courseTitle} · קישורים: <span dir="ltr">{result.origin}</span>
      </p>
      <p style={{color: 'var(--admin-muted)'}}>
        from: {result.from?.name} &lt;{result.from?.email}&gt; · reply-to: {result.replyTo ?? 'none'}
      </p>
      {result.previews.map(preview => (
        <details key={preview.key} style={{border: '1px solid var(--admin-border)', borderRadius: 8, padding: 12, margin: '0 0 12px'}}>
          <summary style={{cursor: 'pointer'}}>{preview.title} · <span dir="ltr">{preview.key}</span> · {preview.subject}</summary>
          {preview.delivery === 'held' && preview.heldReason?.trim() && <p role="note" style={{
            borderInlineStart: '3px solid', padding: 12, fontWeight: 600, overflowWrap: 'anywhere',
          }}>{preview.heldReason}</p>}
          <dl dir="rtl" style={{display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 12px', margin: '12px 0'}}>
            <dt>נושא</dt><dd style={{margin: 0}}>{preview.subject}</dd>
            <dt>שולח</dt><dd style={{margin: 0}} dir="ltr">{preview.from.name} &lt;{preview.from.email}&gt;</dd>
            <dt>תשובה אל</dt><dd style={{margin: 0}} dir="ltr">{preview.replyTo ?? 'none'}</dd>
            <dt>מועד</dt><dd style={{margin: 0}}>{formatDate(preview.sendAt)} ({preview.trigger === 'enrollment' ? 'עם הרשמה' : 'במועד קבוע'})</dd>
            {preview.ctaUrl && <><dt>קישור כפתור</dt><dd style={{margin: 0}} dir="ltr"><a href={preview.ctaUrl} target="_blank" rel="noreferrer">{preview.ctaUrl}</a></dd></>}
            <dt>ביטול מיילים</dt><dd style={{margin: 0}} dir="ltr">{preview.unsubscribeUrl}</dd>
          </dl>
          <pre dir="rtl" style={{whiteSpace: 'pre-wrap', fontFamily: 'inherit', background: 'var(--admin-preview-text-surface)', padding: 12, overflowX: 'auto'}}>{preview.text}</pre>
          <iframe title={`תצוגת HTML של ${preview.title}`} sandbox="" srcDoc={preview.html}
            style={{width: '100%', minHeight: 420, border: '1px solid var(--admin-border)', borderRadius: 8, background: 'var(--admin-preview-surface)'}} />
        </details>
      ))}
      {!result.previews.length && <p>אין מיילים להצגה</p>}
    </>}
  </main>
}
