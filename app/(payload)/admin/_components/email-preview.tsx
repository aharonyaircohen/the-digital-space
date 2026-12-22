'use client'
import {emailsAdminMessage} from '../../../../emails/admin-copy'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useState } from 'react'
import type { SenderSettings } from '../../../../emails/config'
import { contentProblems, renderEmail, sampleVars } from '../../../../emails/render'

function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function EmailTestSend({enabled, extraRecipients}: {enabled: boolean; extraRecipients: string[]}) {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const [chosen, setChosen] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const own = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : ''
  const recipients = [...new Set([own, ...extraRecipients.map(item => item.trim().toLowerCase())].filter(Boolean))]
  if (!enabled || user?.role !== 'admin' || user.disabled) return null
  const selected = recipients.includes(chosen) ? chosen : (recipients[0] ?? '')
  if (!id) return <p style={{margin: '16px 0 0', color: 'var(--admin-muted)'}}>Save the template before sending a test email.</p>

  async function send() {
    if (!selected || !window.confirm(`Send a test email to ${selected}?`)) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/admin/api/email-test-send', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({id, to: selected}),
      })
      const body = await response.json().catch(() => ({})) as {message?: unknown}
      setMessage(typeof body.message === 'string' ? body.message : 'Could not send right now.')
    } catch {
      setMessage('Could not send right now.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div dir="ltr" style={{display: 'grid', gap: 8, margin: '16px 0 0'}}>
      <label style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap'}}>
        Send test email to
        <select value={selected} onChange={event => setChosen(event.target.value)} disabled={busy || recipients.length === 0}>
          {recipients.map(email => <option key={email} value={email}>{email}</option>)}
        </select>
      </label>
      <div style={{display: 'flex', gap: 8, alignItems: 'center'}}>
        <button type="button" onClick={send} disabled={busy || !selected}>Send test email</button>
        <span role="status">{message}</span>
      </div>
    </div>
  )
}

export function EmailPreview({sender, testSend}: {
  sender: SenderSettings
  testSend: {enabled: boolean; extraRecipients: string[]}
}) {
  const subject = useFormFields(([fields]) => text(fields.subject?.value))
  const body = useFormFields(([fields]) => text(fields.body?.value))
  const ctaLabel = useFormFields(([fields]) => text(fields.ctaLabel?.value))
  const ctaUrl = useFormFields(([fields]) => text(fields.ctaUrl?.value))
  const content = {subject, body, ctaLabel, ctaUrl}
  const rendered = renderEmail(content, sampleVars())
  const problems = contentProblems(content)
  return (
    <div className="field-type" style={{marginTop: 24}}>
      <h3 style={{margin: '0 0 8px'}}>Preview</h3>
      <p style={{margin: '0 0 8px', color: 'var(--admin-muted)'}}>With sample data. Subject: <strong><bdi data-admin-content="authored">{rendered.subject || '—'}</bdi></strong></p>
      <p dir="ltr" style={{margin: '0 0 8px', color: 'var(--admin-muted)', textAlign: 'start'}}>
        From: <bdi data-admin-content="authored">{sender.from.name}</bdi> &lt;{sender.from.email}&gt; · Reply-to: {sender.replyTo ?? 'none'}
      </p>
      {sender.warnings.length > 0 && (
        <ul role="note" style={{color: 'var(--admin-email-warning)', margin: '0 0 8px'}}>
          {sender.warnings.map(warning => <li key={warning}>{warning}</li>)}
        </ul>
      )}
      {problems.length > 0 && (
        <ul role="status" style={{color: 'var(--admin-content-error)', margin: '0 0 8px'}}>
          {problems.map(problem => <li key={problem}>{emailsAdminMessage(problem)}</li>)}
        </ul>
      )}
      <iframe title="Email preview" sandbox="" srcDoc={rendered.html}
        style={{width: '100%', minHeight: 480, border: '1px solid var(--admin-border)', borderRadius: 8, background: 'var(--admin-preview-surface)'}} />
      <EmailTestSend enabled={testSend.enabled} extraRecipients={testSend.extraRecipients} />
    </div>
  )
}
