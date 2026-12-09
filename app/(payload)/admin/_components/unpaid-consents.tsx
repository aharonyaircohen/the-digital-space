'use client'

import Link from 'next/link'
import { useAuth } from '@payloadcms/ui'
import { useEffect, useState } from 'react'

export type UnpaidConsentRow = {
  id: number
  name: string
  email: string
  phone: string
  consentDate: string
  course: string
  marketingOptIn: string
}
const title = 'הסכימו ולא שילמו'
const notice = 'לפנייה אישית בלבד; לא לשלוח דיוור בלי הסכמה לדיוור'
const columns = ['שם', 'אימייל', 'טלפון', 'מועד הסכמה', 'קורס', 'הסכמה לדיוור']
const date = new Intl.DateTimeFormat('he-IL', {dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem'})

function formatDate(value: string) {
  const parsed = new Date(value)
  return Number.isNaN(+parsed) ? value : date.format(parsed)
}

export function UnpaidConsentsLink() {
  const {user} = useAuth()
  return user?.role === 'admin' && !user.disabled ? <p><Link href="/admin/unpaid-consents">{title}</Link></p> : null
}

/** Presentational only: no Payload hooks, no writes, and no action buttons. */
export function UnpaidConsentsList({rows, error = ''}: {rows: readonly UnpaidConsentRow[]; error?: string}) {
  return <main dir="rtl" style={{padding: '2rem', overflowX: 'auto'}}>
    <style>{`
      .unpaid-consents-table { width: 100%; text-align: start; border-spacing: 0.75rem; }
      @media (max-width: 640px) {
        .unpaid-consents-table, .unpaid-consents-table thead, .unpaid-consents-table tbody,
        .unpaid-consents-table th, .unpaid-consents-table td, .unpaid-consents-table tr { display: block; }
        .unpaid-consents-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
        .unpaid-consents-table tr { border-bottom: 1px solid var(--admin-border); margin-bottom: 0.75rem; padding-bottom: 0.75rem; }
        .unpaid-consents-table td { display: flex; gap: 0.75rem; padding: 0.15rem 0; }
        .unpaid-consents-table td::before { content: attr(data-label); font-weight: 700; flex: 0 0 7rem; }
        .unpaid-consents-table td[dir="ltr"] { text-align: start; }
      }
    `}</style>
    <h1>{title}</h1>
    <p>{notice}</p>
    {/* CSV download, not an app page */}{/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    <p><a href="/admin/api/unpaid-consents-export">ייצוא ל-CSV</a></p>
    {error && <p role="alert">{error}</p>}
    <table className="unpaid-consents-table">
      <thead><tr>{columns.map(label => <th key={label} scope="col" style={{textAlign: 'start'}}>{label}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td data-label="שם">{row.name}</td>
        <td data-label="אימייל" dir="ltr">{row.email}</td>
        <td data-label="טלפון" dir="ltr">{row.phone}</td>
        <td data-label="מועד הסכמה">{formatDate(row.consentDate)}</td>
        <td data-label="קורס">{row.course}</td>
        <td data-label="הסכמה לדיוור">{row.marketingOptIn}</td>
      </tr>)}</tbody>
    </table>
    {!rows.length && !error && <p>אין רשומות להצגה</p>}
  </main>
}

export function UnpaidConsentsView() {
  const {user} = useAuth()
  const admin = user?.role === 'admin' && !user.disabled
  const [rows, setRows] = useState<UnpaidConsentRow[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!admin) return
    const controller = new AbortController()
    fetch('/admin/api/unpaid-consents', {cache: 'no-store', signal: controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error('לא ניתן לטעון את הרשימה.')
        const data = await response.json() as {rows?: UnpaidConsentRow[]}
        return Array.isArray(data.rows) ? data.rows : []
      })
      .then(loaded => { setRows(loaded); setError('') })
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'לא ניתן לטעון את הרשימה.')
      })
    return () => controller.abort()
  }, [admin])

  return admin ? <UnpaidConsentsList rows={rows} error={error} /> : null
}
