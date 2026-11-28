'use client'

import { useState } from 'react'
import type { CsvMapping } from '../../../../students/csv'
import { decodeStudentCsv } from '../../../../students/csv-encoding'
import { studentEndpoint, studentRequest } from './student-api'

const fields = [
  ['name', 'שם'], ['email', 'אימייל'], ['phone', 'טלפון'],
  ['marketingConsent', 'הסכמה לדיוור'], ['courses', 'קורסים'], ['smooveId', 'מזהה Smoove'],
] as const
const actions = {create: 'יצירה', update: 'עדכון', unchanged: 'ללא שינוי'}
type Result = {row: number; email?: string; action?: keyof typeof actions; enroll?: number; error?: string; warning?: string}
type Preview = {confirmed: false; errors: number; rows: Result[]}
type Confirmed = {confirmed: true; counts: Record<'create' | 'update' | 'unchanged' | 'enroll', number>}

export function StudentImport({onImported}: {onImported: () => void}) {
  const [csv, setCsv] = useState('')
  const [columns, setColumns] = useState<string[]>([])
  const [smoove, setSmoove] = useState<{tags: string[]} | null>(null)
  const [preset, setPreset] = useState(false)
  const [tags, setTags] = useState<Record<string,string>>({})
  const [tagPage, setTagPage] = useState(0)
  const [encoding, setEncoding] = useState('')
  const [mapping, setMapping] = useState<CsvMapping>({})
  const [preview, setPreview] = useState<Preview>()
  const [completed, setCompleted] = useState<Confirmed>()
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load(file?: File) {
    setPreview(undefined)
    setCompleted(undefined)
    setColumns([])
    setCsv('')
    setMapping({})
    setSmoove(null)
    setPreset(false)
    setTags({})
    setTagPage(0)
    setEncoding('')
    setError('')
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      setError('הקובץ גדול מ-2MB.')
      return
    }
    setBusy(true)
    try {
      const {text, encoding} = decodeStudentCsv(await file.arrayBuffer())
      const result = await studentRequest<{columns: string[]; smoove: {tags: string[]} | null}>(undefined, {action: 'columns', csv: text})
      const automatic: CsvMapping = {}
      for (const [name, label] of fields) {
        const index = result.columns.findIndex(column => column.toLowerCase() === name.toLowerCase() || column === label)
        if (index !== -1) automatic[name] = index
      }
      setCsv(text)
      setColumns(result.columns)
      setMapping(automatic)
      setEncoding(encoding)
      setSmoove(result.smoove)
      setPreset(!!result.smoove)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'לא ניתן לקרוא את הקובץ.')
    } finally { setBusy(false) }
  }

  async function run(action: 'preview' | 'confirm') {
    setBusy(true)
    setError('')
    setCompleted(undefined)
    if (action === 'preview') setPreview(undefined)
    try {
      const result = await studentRequest<Preview | Confirmed>(undefined, {action, csv, mapping, ...(preset ? {preset:'smoove',
        tags:Object.entries(tags).filter(([,slug])=>slug.trim()).map(([tag,slug])=>({tag,slug}))} : {})})
      if (result.confirmed) {
        setCompleted(result)
        setPreview(undefined)
        onImported()
      } else {
        setPreview(result)
        setPage(1)
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'ייבוא הקובץ נכשל.')
    } finally { setBusy(false) }
  }

  return <details style={{marginBlock: '1rem'}}>
    <summary>ייבוא לומדים מ-CSV</summary>
    <p><a href={studentEndpoint + '?view=template'}>הורדת תבנית CSV</a></p>
    <p>עד 5,000 שורות בקידוד UTF-8 או Windows-1255. בעמודת הקורסים אפשר להזין מזהים או שמות קצרים ולהפריד ביניהם בנקודה־פסיק (;).</p>
    <label>קובץ CSV{' '}<input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => load(event.target.files?.[0])} /></label>
    {columns.length > 0 && <fieldset style={{marginBlock: '1rem', padding: '1rem'}} disabled={busy}>
      <legend>מיפוי עמודות</legend>
      <p>קידוד מזוהה: {encoding}</p>
      {smoove && <label><input type="checkbox" checked={preset} onChange={event => {
        setPreview(undefined)
        setCompleted(undefined)
        setPreset(event.target.checked)
      }} /> שימוש במיפוי של ייצוא Smoove שזוהה</label>}
      {preset && smoove && smoove.tags.length > 0 && <div>
        <table>
        <thead><tr><th>רשימה או תגית</th><th>מזהה קורס (slug)</th></tr></thead>
        <tbody>{smoove.tags.slice(tagPage * 50, (tagPage + 1) * 50).map(tag => <tr key={tag}><td>{tag}</td><td>
          <input dir="ltr" aria-label={`מזהה קורס (slug) עבור ${tag}`} value={Object.hasOwn(tags,tag) ? tags[tag] : ''} onChange={event => {
            setPreview(undefined)
            setCompleted(undefined)
            setTags({...tags, [tag]:event.target.value})
          }} />
        </td></tr>)}</tbody>
        </table>
        {tagPage > 0 && <button type="button" onClick={() => setTagPage(tagPage - 1)}>תגיות קודמות</button>}{' '}
        {(tagPage + 1) * 50 < smoove.tags.length && <button type="button" onClick={() => setTagPage(tagPage + 1)}>תגיות נוספות</button>}
      </div>}
      {!preset && <div style={{display: 'flex', flexWrap: 'wrap', gap: '1rem'}}>
        {fields.map(([field, label]) => <label key={field}>{label}{' '}
          <select value={mapping[field] ?? ''} onChange={event => {
            setPreview(undefined)
            setCompleted(undefined)
            setMapping({...mapping, [field]: event.target.value === '' ? undefined : Number(event.target.value)})
          }}>
            <option value="">ללא מיפוי</option>
            {columns.map((column, index) => <option key={index} value={index}>{index + 1}. {column || 'ללא כותרת'}</option>)}
          </select>
        </label>)}
      </div>}
      <button type="button" style={{marginTop: '0.75rem'}} disabled={!preset && (mapping.name === undefined || mapping.email === undefined)}
        onClick={() => run('preview')}>תצוגה מקדימה</button>
    </fieldset>}
    {busy && <p role="status">מעבדים את הקובץ…</p>}
    {error && <p role="alert">{error}</p>}
    {preview && (() => {
      const counts = {create: 0, update: 0, enroll: 0}
      for (const row of preview.rows) {
        if (row.action === 'create' || row.action === 'update') counts[row.action]++
        counts.enroll += row.enroll ?? 0
      }
      return <section aria-label="תצוגה מקדימה">
        <p>יצירה: {counts.create} · עדכון: {counts.update} · הרשמות חדשות: {counts.enroll} · שגיאות: {preview.errors}</p>
        <table>
          <thead><tr><th>שורה</th><th>אימייל</th><th>פעולה</th><th>הרשמות חדשות</th><th>הערה או שגיאה</th></tr></thead>
          <tbody>{preview.rows.slice((page - 1) * 50, page * 50).map(row => <tr key={row.row}>
            <td>{row.row}</td><td>{row.email}</td><td>{row.action && actions[row.action]}</td><td>{row.enroll}</td><td>{row.error ?? row.warning}</td>
          </tr>)}</tbody>
        </table>
        {page > 1 && <button type="button" onClick={() => setPage(page - 1)}>הקודם</button>}{' '}
        {page * 50 < preview.rows.length && <button type="button" onClick={() => setPage(page + 1)}>הבא</button>}{' '}
        {preview.errors > 0 && <p>יש לתקן את השורות עם השגיאות ולהעלות מחדש את הקובץ.</p>}
        <button type="button" disabled={busy || preview.errors > 0 || !preview.rows.length} onClick={() => run('confirm')}>אישור ייבוא</button>
      </section>
    })()}
    {completed && <p role="status">הייבוא הושלם. נוצרו {completed.counts.create}, עודכנו {completed.counts.update}, נוספו {completed.counts.enroll} הרשמות.</p>}
  </details>
}
