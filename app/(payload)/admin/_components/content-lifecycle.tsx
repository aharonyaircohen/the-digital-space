'use client'

import {Button, useAuth, useDocumentInfo, useFormModified, useTranslation} from '@payloadcms/ui'
import {useState} from 'react'

/** Lifecycle actions use Payload's approved Hebrew translations and native controls.
 * Reload after the transaction to discard stale publication/relationship state. */
export function ContentLifecycle() {
  const {user} = useAuth()
  const {id, collectionSlug, data, documentIsLocked} = useDocumentInfo()
  const modified = useFormModified()
  const {t} = useTranslation()
  const [busy, setBusy] = useState(false)
  const [references, setReferences] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  if (!id || !collectionSlug || user?.role !== 'admin' || user.disabled) return null
  const action = data?.archivedAt ? 'restore' : 'archive'
  async function change() {
    if (busy || modified || documentIsLocked) return
    setBusy(true)
    setFailed(false)
    setReferences([])
    try {
      const response = await fetch(`/admin/api/${encodeURIComponent(collectionSlug!)}/${encodeURIComponent(String(id))}/${action}`, {
        method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: '{}',
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        const values = body?.errors?.[0]?.data?.references
        if (Array.isArray(values)) setReferences(values.filter((value): value is string => typeof value === 'string' && /^(?:site-[a-z-]+|courses|lessons)\/[0-9]+$/.test(value)))
        throw new Error('Lifecycle action failed')
      }
      window.location.reload()
    } catch {setFailed(true); setBusy(false)}
  }
  return <div dir="rtl" data-content-lifecycle={action}>
    <Button type="button" buttonStyle="secondary" disabled={busy || modified || Boolean(documentIsLocked)} onClick={change}>
      {busy ? t('general:loading') : action === 'restore' ? t('general:restore') : t('general:remove')}
    </Button>
    {modified && <p role="status">{t('general:saveChanges')}</p>}
    {references.length > 0 && <ul>{references.map(reference => <li key={reference}><a href={`/admin/collections/${reference}`}>{reference}</a></li>)}</ul>}
    {failed && <p role="alert">{t('error:unknown')}</p>}
  </div>
}
