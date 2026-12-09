'use client'

import { useAuth, useDocumentInfo } from '@payloadcms/ui'
import { useState } from 'react'

type CourseOption = {id: string | number; title?: string | null}
type Mode = 'shift' | 'date'
type RequestBody = {sourceCourseId: string; targetCourseId: string; shiftDays?: number; newFirstDate?: string; planHash?: string;
  createdKeys?: string[]; skippedKeys?: string[]}
type PlanRow = {
  key: string
  title: string
  trigger: string
  bodyMarked: boolean
  error?: string | null
  oldSendAt: string | null
  newSendAt: string | null
  oldSendUntil: string | null
  newSendUntil: string | null
  oldNotBefore: string | null
  newNotBefore: string | null
}
type Plan = {created: PlanRow[]; skipped: {key: string; title: string}[]; shiftDays: number; planHash: string}
type Preview = {key: string; request: RequestBody; plan: Plan}

const help = 'ההעתקה יוצרת טיוטות בלבד, בלי נמענים ובלי רשומות שליחה. המיילים בקורס המקור לא משתנים. תאריכים בגוף המייל מסומנים ב-[[לבדוק]] עד לסקירה.'
const dateTime = new Intl.DateTimeFormat('he-IL', {dateStyle: 'short', timeStyle: 'short'})
const when = (value: string | null) => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : dateTime.format(date)
}
const signature = (source: string, target: string, mode: Mode, shift: string, date: string) =>
  JSON.stringify([source, target, mode, shift.trim(), date.trim()])
const columns = ['מזהה', 'שם', 'שליחה לפני', 'שליחה אחרי', 'סוף חלון לפני', 'סוף חלון אחרי', 'הרשמה מלפני', 'הרשמה מאחרי', 'גוף מסומן', 'שגיאה']

export function CopyEmailSet() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const [target, setTarget] = useState('')
  const [mode, setMode] = useState<Mode>('shift')
  const [shift, setShift] = useState('')
  const [firstDate, setFirstDate] = useState('')
  const [courses, setCourses] = useState<CourseOption[]>([])
  const [coursesLoaded, setCoursesLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)

  if (!id || user?.role !== 'admin' || user.disabled) return null
  const source = String(id)
  const currentKey = signature(source, target, mode, shift, firstDate)
  const shiftValue = shift.trim()
  const shiftValid = /^-?\d{1,15}$/.test(shiftValue) && Number.isSafeInteger(Number(shiftValue))
  const canPreview = Boolean(target) && (mode === 'shift' ? shiftValid : Boolean(firstDate.trim()))

  async function loadCourses(force = false) {
    if (busy || (coursesLoaded && !force)) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/admin/api/courses?limit=100&depth=0', {cache: 'no-store'})
      if (!response.ok) throw new Error('courses unavailable')
      const data = await response.json() as {docs?: CourseOption[]}
      setCourses((data.docs ?? []).filter(course => String(course.id) !== source))
      setCoursesLoaded(true)
    } catch {
      setError('טעינת הקורסים נכשלה.')
    } finally {
      setBusy(false)
    }
  }

  function requestBody(): RequestBody {
    if (!target || !canPreview) throw new Error('invalid form')
    return mode === 'shift'
      ? {sourceCourseId: source, targetCourseId: target, shiftDays: Number(shiftValue)}
      : {sourceCourseId: source, targetCourseId: target, newFirstDate: firstDate.trim()}
  }

  async function showPreview() {
    if (busy) return
    setPreview(null)
    setResult('')
    setError('')
    let request: RequestBody
    try {
      request = requestBody()
    } catch {
      setError('יש לבחור קורס יעד ומספר ימים שלם או מועד ראשון חדש.')
      return
    }
    setBusy(true)
    try {
      const response = await fetch('/admin/api/copy-course-emails-preview', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request),
      })
      const payload = await response.json() as Plan & {errors?: {message?: string}[]}
      if (!response.ok) throw new Error(payload.errors?.[0]?.message || 'preview failed')
      if (typeof payload.planHash !== 'string') throw new Error('התצוגה המקדימה נכשלה.')
      setPreview({key: signature(source, target, mode, shift, firstDate),
        request: {...request, planHash: payload.planHash,
          createdKeys: payload.created.map(row => row.key),
          skippedKeys: payload.skipped.map(row => row.key)}, plan: payload})
    } catch (error) {
      setError(error instanceof Error && error.message && error.message !== 'preview failed'
        ? error.message
        : 'התצוגה המקדימה נכשלה.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmCopy() {
    if (busy || !current || current.plan.created.some(row => row.error)) return
    const request = {...current.request, planHash: current.plan.planHash,
      createdKeys: current.plan.created.map(row => row.key),
      skippedKeys: current.plan.skipped.map(row => row.key)}
    if (!window.confirm('ליצור את העותקים בקורס היעד כטיוטות?')) return
    setPreview(null)
    setBusy(true)
    setError('')
    setResult('')
    try {
      const response = await fetch('/admin/api/copy-course-emails', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(request),
      })
      const payload = await response.json() as Plan & {errors?: {message?: string}[]; note?: string}
      if (response.status === 409) {
        setPreview(null)
        setError(payload.errors?.[0]?.message || 'הנתונים השתנו. יש להריץ תצוגה מקדימה מחדש.')
        return
      }
      if (!response.ok) throw new Error(payload.errors?.[0]?.message || 'copy failed')
      const skipped = payload.skipped.map(item => item.key).join(', ')
      setResult(`נוצרו ${payload.created.length} טיוטות.${payload.note ? ` ${payload.note}.` : ''}${skipped ? ` מזהים שנדלגו: ${skipped}` : ''}`)
    } catch (error) {
      setError(error instanceof Error && error.message && error.message !== 'copy failed'
        ? error.message
        : 'ההעתקה נכשלה. יש להריץ תצוגה מקדימה מחדש.')
    } finally {
      setBusy(false)
    }
  }

  const current = preview?.key === currentKey ? preview : null
  return <section dir="rtl" style={{display: 'grid', gap: 10, marginBlock: '1rem', padding: '1rem', border: '1px solid var(--admin-border)', borderRadius: 6}}>
    <h3 style={{margin: 0}}>העתקת סט מיילים לקורס אחר</h3>
    <p style={{margin: 0, fontSize: 13}}>{help}</p>
    <div style={{display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))'}}>
      <label style={{display: 'grid', gap: 4}}>קורס יעד
        <select value={target} onFocus={() => void loadCourses()} onChange={event => {
          setTarget(event.target.value)
          setPreview(null)
          setResult('')
        }}>
          <option value="">בחירת קורס</option>
          {courses.map(course => <option key={course.id} value={course.id}>
            {course.title || `קורס #${course.id}`} (#{course.id})
          </option>)}
        </select>
      </label>
      <div style={{display: 'grid', gap: 4, alignContent: 'end'}}>
        <label><input type="radio" name="copy-email-mode" checked={mode === 'shift'} onChange={() => {
          setMode('shift')
          setPreview(null)
        }} /> הזזה בימים</label>
        <input type="number" step={1} value={shift} aria-label="הזזה בימים" disabled={mode !== 'shift'} onChange={event => {
          setShift(event.target.value)
          setPreview(null)
        }} />
      </div>
      <div style={{display: 'grid', gap: 4, alignContent: 'end'}}>
        <label><input type="radio" name="copy-email-mode" checked={mode === 'date'} onChange={() => {
          setMode('date')
          setPreview(null)
        }} /> מועד ראשון חדש</label>
        <input type="date" value={firstDate} aria-label="מועד ראשון חדש" disabled={mode !== 'date'} onChange={event => {
          setFirstDate(event.target.value)
          setPreview(null)
        }} />
      </div>
    </div>
    <div style={{display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center'}}>
      <button type="button" disabled={!canPreview || busy} onClick={() => void showPreview()}>תצוגה מקדימה</button>
      <button type="button" disabled={!current || busy || current.plan.created.some(row => row.error)}
        onClick={() => void confirmCopy()}>אישור העתקה</button>
      <button type="button" disabled={busy} onClick={() => void loadCourses(true)}>רענון קורסים</button>
      <span role="status">{result}</span>
    </div>
    {error && <p role="alert" style={{margin: 0}}>{error}</p>}
    {current && <div style={{display: 'grid', gap: 8}}>
      <p style={{margin: 0}}>הזזה: {current.plan.shiftDays} ימים. יווצרו {current.plan.created.filter(row => !row.error).length} טיוטות בקורס היעד.</p>
      {current.plan.created.some(row => row.error) && <p role="alert" style={{margin: 0}}>לא ניתן לאשר: יש תאריכים שאינם תקפים אחרי ההזזה.</p>}
      <div style={{overflowX: 'auto'}}>
        <table style={{borderCollapse: 'collapse', fontSize: 12}}>
          <thead><tr>{columns.map(label => <th key={label} scope="col" style={{padding: 4, borderBottom: '1px solid var(--admin-border)'}}>{label}</th>)}</tr></thead>
          <tbody>{current.plan.created.map(row => <tr key={row.key}>
            <td style={{padding: 4}}>{row.key}</td>
            <td style={{padding: 4}}>{row.title}</td>
            <td style={{padding: 4}}>{when(row.oldSendAt)}</td>
            <td style={{padding: 4}}>{when(row.newSendAt)}</td>
            <td style={{padding: 4}}>{when(row.oldSendUntil)}</td>
            <td style={{padding: 4}}>{when(row.newSendUntil)}</td>
            <td style={{padding: 4}}>{when(row.oldNotBefore)}</td>
            <td style={{padding: 4}}>{when(row.newNotBefore)}</td>
            <td style={{padding: 4}}>{row.bodyMarked ? 'כן' : 'לא'}</td>
            <td style={{padding: 4}}>{row.error || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {current.plan.skipped.length > 0 && <div>
        <b>מזהים קיימים בקורס היעד</b>
        <ul style={{marginBlock: 4}}>{current.plan.skipped.map(item => <li key={item.key}>
          {item.key} — {item.title} (ידולג (מזהה קיים))
        </li>)}</ul>
      </div>}
    </div>}
  </section>
}
