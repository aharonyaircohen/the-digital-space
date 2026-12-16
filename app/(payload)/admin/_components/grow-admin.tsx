'use client'

import { useAuth, useDocumentInfo } from '@payloadcms/ui'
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
        updated:'השינוי נשמר.', processed:'התשלום עובד מחדש.', needs_review:'התשלום עדיין דורש בדיקה.',
        failed:'לא ניתן היה לעבד את התשלום.', invalid:'פרטי הפעולה אינם תקינים.',
        unchanged:'לא בוצע שינוי. ייתכן שהאימייל תפוס או שהחשבון כבר מחובר ל-Google.',
      }
      setMessage(messages[result.status] ?? 'הפעולה נכשלה. אפשר לנסות שוב.')
      setRevision(value => value + 1)
      return result
    } catch {
      setMessage('הפעולה נכשלה. אפשר לנסות שוב.')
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
  return <section dir="rtl">
    <h3>חיבור Grow</h3>
    <p>יש לשמור את הכתובת במקום מאובטח. החלפת כתובת מבטלת מיד את הכתובת הקודמת.</p>
    <button type="button" disabled={busy || !details} onClick={async () => {
      if (details?.connected && !window.confirm('הכתובת הקודמת תפסיק לעבוד מיד. להמשיך?')) return
      const result = await act('rotate')
      if (result?.url) setUrl(result.url)
    }}>{details?.connected ? 'החלף כתובת' : 'צור כתובת Webhook'}</button>
    {url && <p><label>העתקת כתובת חד-פעמית <input dir="ltr" value={url} readOnly onFocus={event => event.currentTarget.select()}/></label></p>}
    <p role="status">{message}</p>
  </section>
}

export function LearnerLoginEmail() {
  const {active,details,busy,message,act} = useGrowAdmin('learner')
  const [email,setEmail] = useState('')
  if (!active || !details?.unbound) return null
  return <section dir="rtl">
    <label>כתובת כניסה חדשה <input type="email" dir="ltr" value={email} onChange={event => setEmail(event.target.value)}/></label>
    <button type="button" disabled={busy || !email} onClick={() => act('email',{email})}>שינוי כתובת כניסה</button>
    <p role="status">{message}</p>
  </section>
}

export function PaymentFilters() {
  const filter = (operation: string, value: string) => '/admin/collections/payments?' +
    new URLSearchParams({['where[outcome]['+operation+']']:value}).toString()
  return <nav dir="rtl" aria-label="סינון תשלומים">
    <Link href="/admin/collections/payments">כל התשלומים</Link>{' · '}
    <Link href={filter('equals','needs_review')}>נדרשת בדיקה</Link>{' · '}
    <Link href={filter('in','refunded_access_kept,refunded_access_revoked')}>תשלומים שהוחזרו</Link>{' · '}
    {/* CSV download, not an app page */}{/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    <a href="/admin/api/payments-export">ייצוא משלמים ל-CSV</a>
  </nav>
}

export function PaymentActions() {
  const {active,details,busy,message,act} = useGrowAdmin('payment')
  const [courseId,setCourseId] = useState('')
  const [email,setEmail] = useState('')
  const [revoke,setRevoke] = useState(false)
  if (!active || !details) return null
  const review = details.outcome === 'needs_review' || details.outcome === 'failed'
  return <section dir="rtl">
    <h3>פעולות תשלום</h3>
    {details.userId && <p><a href={'/admin/collections/users/'+details.userId}>פתח רשומת לומד</a></p>}
    {review && <div>
      {!details.userId && <label>אימייל מתוקן לכניסה <input type="email" dir="ltr" value={email} onChange={event => setEmail(event.target.value)}/></label>}
      <button type="button" disabled={busy} onClick={() => act('retry',{email})}>עבד מחדש</button>
      {!details.userId && <>
        <label>מספר קורס <input inputMode="numeric" value={courseId} onChange={event => setCourseId(event.target.value)}/></label>
        <button type="button" disabled={busy || !courseId} onClick={() => act('retry',{courseId,email})}>שייך לקורס</button>
      </>}
    </div>}
    {details.paid && details.pageId && <button type="button" disabled={busy} onClick={() => {
      if (window.confirm('לקבוע את מזהה הדף שהתקבל כמזהה הדף של הקורס?')) return act('pin')
    }}>קבע כמזהה הדף של הקורס</button>}
    {details.paid && !details.refunded && <div>
      <label>גישה לאחר החזר <select value={revoke ? 'revoke' : 'keep'} onChange={event => setRevoke(event.target.value === 'revoke')}>
        <option value="keep">השאר גישה</option><option value="revoke">בטל גישה לקורס</option>
      </select></label>
      <button type="button" disabled={busy} onClick={() => {
        if (window.confirm('לרשום במערכת החזר שכבר בוצע ב-Grow?')) return act('refund',{revoke})
      }}>סימון כהוחזר</button>
    </div>}
    <p role="status">{message}</p>
  </section>
}

export function ConsentCell({cellData}: {cellData?: string | null}) {
  if (!cellData) return null
  const missing = cellData === 'חסרה' || cellData === 'לא ניתן לבדוק'
  return <span dir="rtl" {...(missing ? {
    role: 'status' as const,
    title: 'אזהרה בלבד. ההרשמה לא נחסמה והלומד לא מקבל פנייה.',
    style: {fontWeight: 700, color: 'var(--admin-consent-warning)'},
  } : {})}>{cellData}</span>
}
