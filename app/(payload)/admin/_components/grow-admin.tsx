'use client'

import {adminConsentLabel, adminConsentWarning} from '../../../../landing/admin-consent'
import { useAuth, useDocumentInfo, useField } from '@payloadcms/ui'
import Link from 'next/link'
import { useEffect, useState } from 'react'

type Details = {connected?:boolean;unbound?:boolean;paid?:boolean;refunded?:boolean;userId?:number;pageId?:string;outcome?:string}

function useGrowAdmin(kind: string) {
  const {id} = useDocumentInfo()
  const {user} = useAuth()
  const active = user?.role === 'admin' && !user.disabled
  const [details,setDetails] = useState<Details>()
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [revision,setRevision] = useState(0)
  useEffect(() => {
    if (!id || !active) return
    const controller = new AbortController()
    fetch('/admin/api/grow-admin?kind='+kind+'&id='+encodeURIComponent(id), {signal:controller.signal})
      .then(response => response.ok ? response.json() : Promise.reject())
      .then(setDetails).catch(() => {})
    return () => controller.abort()
  },[id,kind,active,revision])
  async function act(action: string, fields: object = {}) {
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/admin/api/grow-admin', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id,action,...fields})})
      const result = await response.json()
      const messages: Record<string,string> = {
        updated:'Changes saved.', processed:'Payment reprocessed.', needs_review:'The payment still needs review.',
        failed:'Could not process the payment.', invalid:'Invalid action details.',
        unchanged:'No changes made. The email may be in use or the account may already be linked to Google.',
      }
      setMessage(messages[result.status] ?? 'Could not complete the action. Try again.')
      setRevision(value => value + 1)
      return result
    } catch {
      setMessage('Could not complete the action. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return {id,active,details,busy,message,act}
}

export function GrowConnection() {
  const {id,active,details,busy,message,act} = useGrowAdmin('course')
  const [url,setUrl] = useState('')
  if (!id || !active) return null
  return <section dir="ltr">
    <h3>Grow integration</h3>
    <p>Store the URL securely. Replacing it immediately invalidates the previous URL.</p>
    <button type="button" disabled={busy || !details} onClick={async () => {
      if (details?.connected && !window.confirm('The previous URL will stop working immediately. Continue?')) return
      const result = await act('rotate')
      if (result?.url) setUrl(result.url)
    }}>{details?.connected ? 'Replace URL' : 'Create webhook URL'}</button>
    {url && <p><label>Copy one-time URL <input dir="ltr" value={url} readOnly onFocus={event => event.currentTarget.select()}/></label></p>}
    <p role="status">{message}</p>
  </section>
}

export function LearnerLoginEmail() {
  const {active,details,busy,message,act} = useGrowAdmin('learner')
  const [email,setEmail] = useState('')
  if (!active || !details?.unbound) return null
  return <section dir="ltr">
    <label>New login email <input type="email" dir="ltr" value={email} onChange={event => setEmail(event.target.value)}/></label>
    <button type="button" disabled={busy || !email} onClick={() => act('email',{email})}>Change login email</button>
    <p role="status">{message}</p>
  </section>
}

export function PaymentFilters() {
  const filter = (operation: string, value: string) => '/admin/collections/payments?' +
    new URLSearchParams({['where[outcome]['+operation+']']:value}).toString()
  return <nav dir="ltr" aria-label="Payment filters">
    <Link href="/admin/collections/payments">All payments</Link>{' · '}
    <Link href={filter('equals','needs_review')}>Needs review</Link>{' · '}
    <Link href={filter('in','refunded_access_kept,refunded_access_revoked')}>Refunded payments</Link>{' · '}
    {/* CSV download, not an app page */}{/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    <a href="/admin/api/payments-export">Export payers to CSV</a>
  </nav>
}

export function PaymentActions() {
  const {active,details,busy,message,act} = useGrowAdmin('payment')
  const [courseId,setCourseId] = useState('')
  const [email,setEmail] = useState('')
  const [revoke,setRevoke] = useState(false)
  if (!active || !details) return null
  const review = details.outcome === 'needs_review' || details.outcome === 'failed'
  return <section dir="ltr">
    <h3>Payment actions</h3>
    {details.userId && <p><a href={'/admin/collections/users/'+details.userId}>Open learner record</a></p>}
    {review && <div>
      {!details.userId && <label>Corrected login email <input type="email" dir="ltr" value={email} onChange={event => setEmail(event.target.value)}/></label>}
      <button type="button" disabled={busy} onClick={() => act('retry',{email})}>Reprocess</button>
      {!details.userId && <>
        <label>Course ID <input inputMode="numeric" value={courseId} onChange={event => setCourseId(event.target.value)}/></label>
        <button type="button" disabled={busy || !courseId} onClick={() => act('retry',{courseId,email})}>Assign to course</button>
      </>}
    </div>}
    {details.paid && details.pageId && <button type="button" disabled={busy} onClick={() => {
      if (window.confirm('Set the received page ID as the course page ID?')) return act('pin')
    }}>Set as course page ID</button>}
    {details.paid && !details.refunded && <div>
      <label>Access after refund <select value={revoke ? 'revoke' : 'keep'} onChange={event => setRevoke(event.target.value === 'revoke')}>
        <option value="keep">Keep access</option><option value="revoke">Revoke course access</option>
      </select></label>
      <button type="button" disabled={busy} onClick={() => {
        if (window.confirm('Record a refund already completed in Grow?')) return act('refund',{revoke})
      }}>Mark as refunded</button>
    </div>}
    <p role="status">{message}</p>
  </section>
}

export function ConsentCell({cellData}: {cellData?: string | null}) {
  if (!cellData) return null
  const missing = adminConsentWarning(cellData)
  return <span dir="ltr" {...(missing ? {
    role: 'status' as const,
    title: 'Warning only. Enrollment was not blocked and the learner is not contacted.',
    style: {fontWeight: 700, color: 'var(--admin-consent-warning)'},
  } : {})}>{adminConsentLabel(cellData)}</span>
}

export function ConsentField({path}: {path: string}) {
  const {value} = useField<string>({path})
  return <fieldset dir="ltr"><legend>Consent</legend><ConsentCell cellData={value}/></fieldset>
}
