'use client'

import { useAuth, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useEffect, useState } from 'react'
import { studentRequest, type Choice } from './student-api'

export function RecordPicker({kind, value, onChange, label}: {
  kind: 'course' | 'learner'
  value: string
  onChange: (value: string) => void
  label: string
}) {
  const [search, setSearch] = useState('')
  const [choices, setChoices] = useState<Choice[]>([])
  const [selected, setSelected] = useState<Choice>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      studentRequest<{choices: Choice[]}>(new URLSearchParams({view: 'choices', kind, q: search}), undefined, controller.signal)
        .then(result => { setChoices(result.choices); setError(false) })
        .catch(() => { if (!controller.signal.aborted) setError(true) })
    }, 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [kind, search])
  const options = selected && !choices.some(choice => choice.id === selected.id) ? [selected, ...choices] : choices
  return <>
    <label>Search {label}{' '}<input value={search} onChange={event => setSearch(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} /></label>{' '}
    <label>{label}{' '}<select value={value} onChange={event => {
      setSelected(options.find(choice => String(choice.id) === event.target.value))
      onChange(event.target.value)
    }}>
      <option value="">Select</option>
      {options.map(choice => <option key={choice.id} value={choice.id} dir="auto" data-admin-content="authored">{choice.label} (#{choice.id})</option>)}
    </select></label>{' '}
    {error && <span role="alert">Could not load options.</span>}
  </>
}

function Enrollments({kind, id}: {kind: 'course' | 'learner'; id: number | string}) {
  const [rows, setRows] = useState<Choice[]>([])
  const [selected, setSelected] = useState('')
  const [page, setPage] = useState(1)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const other = kind === 'course' ? 'learner' : 'course'

  useEffect(() => {
    const controller = new AbortController()
    studentRequest<{rows: Choice[]; more: boolean}>(new URLSearchParams({view: 'enrollments', kind, id: String(id), page: String(page)}), undefined, controller.signal)
      .then(result => { setRows(result.rows); setMore(result.more) })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load enrollments. Try again.') })
    return () => controller.abort()
  }, [id, kind, page, revision])

  async function change(action: 'enroll' | 'unenroll', otherId: string | number) {
    if (busy || !otherId || (action === 'unenroll' && !window.confirm('Revoke this course enrollment?'))) return
    setBusy(true)
    setError('')
    try {
      await studentRequest(undefined, {action, learnerId: kind === 'learner' ? id : otherId, courseId: kind === 'course' ? id : otherId})
      setPage(1)
      setRevision(value => value + 1)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not update enrollment.')
    } finally { setBusy(false) }
  }

  return <fieldset dir="ltr" style={{marginBlock: '1rem', padding: '1rem'}}>
    <legend>{kind === 'course' ? 'Course learners' : 'Course enrollments'}</legend>
    <RecordPicker kind={other} value={selected} onChange={setSelected} label={other === 'course' ? 'Course' : 'Learner'} />
    <button type="button" disabled={!selected || busy} onClick={() => change('enroll', selected)}>Add enrollment</button>
    {error && <p role="alert">{error}</p>}
    {rows.length ? <ul>{rows.map(row => <li key={row.id}><bdi data-admin-content="authored">{row.label}</bdi>{' '}
      <button type="button" disabled={busy} onClick={() => change('unenroll', row.id)}>Revoke enrollment</button></li>)}</ul>
      : <p>No enrollments to display.</p>}
    {page > 1 && <button type="button" onClick={() => setPage(page - 1)}>Previous</button>}{' '}
    {more && <button type="button" onClick={() => setPage(page + 1)}>Next</button>}
  </fieldset>
}

export function LearnerEnrollments() {
  const {id} = useDocumentInfo()
  const {user} = useAuth()
  const role = useFormFields(([fields]) => fields.role?.value)
  return id && user?.role === 'admin' && role === 'learner' ? <Enrollments kind="learner" id={id} /> : null
}

export function CourseEnrollments() {
  const {id} = useDocumentInfo()
  const {user} = useAuth()
  return id && user?.role === 'admin' ? <Enrollments kind="course" id={id} /> : null
}
