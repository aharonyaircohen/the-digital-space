'use client'

import Link from 'next/link'
import { useAuth } from '@payloadcms/ui'
import { useEffect, useState } from 'react'
import { RecordPicker } from './student-enrollments'
import { StudentImport } from './student-import'
import { studentEndpoint, studentRequest } from './student-api'

type StudentRow = {
  id: number; name: string; email: string; courseCount: number
  googleBound: boolean; disabled: boolean; marketingConsent: boolean; createdAt: string
}
const yesNo = (value: boolean) => value ? 'Yes' : 'No'
const date = new Intl.DateTimeFormat('en-GB')

export function StudentsLink() {
  const {user} = useAuth()
  return user?.role === 'admin' ? <p><Link href="/admin/students">Manage learners and import CSV</Link></p> : null
}

export function StudentsView() {
  const {user} = useAuth()
  const [search, setSearch] = useState('')
  const [consent, setConsent] = useState('')
  const [course, setCourse] = useState('')
  const [page, setPage] = useState(1)
  const [rows, setRows] = useState<StudentRow[]>([])
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const filter = new URLSearchParams({q: search, ...(consent ? {consent} : {}), ...(course ? {course} : {})})
  const query = filter.toString()

  useEffect(() => {
    if (user?.role !== 'admin') return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(query)
      params.set('page', String(page))
      studentRequest<{rows: StudentRow[]; more: boolean}>(params, undefined, controller.signal)
        .then(result => { setRows(result.rows); setMore(result.more); setError('') })
        .catch(error => { if (!controller.signal.aborted) setError(error.message) })
    }, 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query, page, revision, user?.role])

  if (user?.role !== 'admin') return null
  filter.set('view', 'export')
  return <main dir="ltr" style={{padding: '2rem', overflowX: 'auto'}}>
    <h1>Learners</h1>
    <p><Link href="/admin/collections/users">Back to users</Link></p>
    <StudentImport onImported={() => { setPage(1); setRevision(value => value + 1) }} />
    <fieldset style={{marginBlock: '1rem', padding: '1rem'}}>
      <legend>Filter learners</legend>
      <div style={{display: 'flex', flexWrap: 'wrap', gap: '0.75rem'}}>
        <label>Name or email{' '}<input value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} /></label>
        <label>Marketing consent{' '}<select value={consent} onChange={event => { setConsent(event.target.value); setPage(1) }}>
          <option value="">All</option><option value="true">Yes</option><option value="false">No</option>
        </select></label>
        <RecordPicker kind="course" value={course} onChange={value => { setCourse(value); setPage(1) }} label="Course" />
        <a href={studentEndpoint + '?' + filter}>Export filtered list to CSV</a>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <table style={{width: '100%', textAlign: 'start', borderSpacing: '0.75rem'}}>
      <thead><tr>{['Name', 'Email', 'Courses', 'Google linked', 'Disabled', 'Marketing consent', 'Created at']
        .map(label => <th key={label} scope="col" style={{textAlign: 'start'}}>{label}</th>)}</tr></thead>
      <tbody>{rows.map(student => <tr key={student.id}>
        <td><a href={'/admin/collections/users/' + student.id}><bdi data-admin-content="authored">{student.name}</bdi></a></td>
        <td dir="ltr" style={{textAlign: 'start'}}>{student.email}</td>
        <td>{student.courseCount}</td><td>{yesNo(student.googleBound)}</td><td>{yesNo(student.disabled)}</td>
        <td>{yesNo(student.marketingConsent)}</td><td>{date.format(new Date(student.createdAt))}</td>
      </tr>)}</tbody>
    </table>
    {!rows.length && !error && <p>No learners match these filters.</p>}
    {page > 1 && <button type="button" onClick={() => setPage(page - 1)}>Previous</button>}{' '}
    {more && <button type="button" onClick={() => setPage(page + 1)}>Next</button>}
  </main>
}
