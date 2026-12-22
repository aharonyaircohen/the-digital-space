'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useEffect, useState } from 'react'

const endpoint = '/admin/api/progress-report'
type Row = { id: number; label: string; percent: number; completed: number; total: number; lastActivity: string | null }
const dateTime = new Intl.DateTimeFormat('en-GB', {dateStyle: 'short', timeStyle: 'short'})

function ProgressReport({scope, id}: {scope: 'course' | 'learner'; id: string | number}) {
  const [rows, setRows] = useState<Row[]>([])
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const query = new URLSearchParams({scope, id: String(id)}).toString()

  useEffect(() => {
    const controller = new AbortController()
    fetch(endpoint + '?' + query + '&page=' + page, {cache: 'no-store', signal: controller.signal})
      .then(response => {
        if (!response.ok) throw new Error('Unable to load progress')
        return response.json()
      })
      .then(result => { setRows(result.rows); setMore(result.more); setError(false) })
      .catch(() => { if (!controller.signal.aborted) { setRows([]); setMore(false); setError(true) } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [query, page])

  function goToPage(next: number) {
    setLoading(true)
    setPage(next)
  }

  return <fieldset dir="ltr" style={{marginBlock: '1rem', padding: '1rem', overflowX: 'auto'}}>
    <legend>{scope === 'course' ? 'Learner progress' : 'Course progress'}</legend>
    {scope === 'course' && <p><a href={endpoint + '?' + query + '&export=csv'}>Export progress to CSV</a></p>}
    {loading && <p role="status">Loading progress…</p>}
    {error && <p role="alert">Could not load progress. Try again.</p>}
    {rows.length > 0 && <table style={{width: '100%', textAlign: 'start', borderSpacing: '0.75rem'}}>
      <thead><tr>
        {[scope === 'course' ? 'Learner' : 'Course', 'Completion', 'Lessons completed', 'Last activity']
          .map(label => <th key={label} scope="col" style={{textAlign: 'start'}}>{label}</th>)}
      </tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td><a href={'/admin/collections/' + (scope === 'course' ? 'users/' : 'courses/') + row.id}><bdi data-admin-content="authored">{row.label}</bdi></a></td>
        <td><bdi>{row.percent}%</bdi></td><td>{row.completed} of {row.total}</td>
        <td>{row.lastActivity ? dateTime.format(new Date(row.lastActivity)) : '—'}</td>
      </tr>)}</tbody>
    </table>}
    {!rows.length && !loading && !error && <p>No enrollments to display.</p>}
    {page > 1 && <button type="button" disabled={loading} onClick={() => goToPage(page - 1)}>Previous</button>}{' '}
    {more && <button type="button" disabled={loading} onClick={() => goToPage(page + 1)}>Next</button>}
  </fieldset>
}

export function CourseProgressReport() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  return user?.role === 'admin' && id ? <ProgressReport key={id} scope="course" id={id} /> : null
}

export function LearnerProgressReport() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const role = useFormFields(([fields]) => fields.role?.value)
  return user?.role === 'admin' && id && role === 'learner' ? <ProgressReport key={id} scope="learner" id={id} /> : null
}
