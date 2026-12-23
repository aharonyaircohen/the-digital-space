'use client'

import { useAuth, useDocumentInfo, useField } from '@payloadcms/ui'
import { useEffect, useState } from 'react'
import { defaultQuestions, questionRequired, scaleRange, type Question, type surveyReport } from '../../../../surveys/domain'

type Report = ReturnType<typeof surveyReport> & {locked: boolean}

function useSurveyReport(id: string | number | undefined) {
  const [loaded, setLoaded] = useState<{url: string; result?: Report}>()
  const url = '/admin/api/survey-report?id=' + encodeURIComponent(String(id))

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    fetch(url, {signal: controller.signal, cache: 'no-store'})
      .then(response => {
        if (!response.ok) throw new Error('Report unavailable')
        return response.json()
      })
      .then(result => { if (!controller.signal.aborted) setLoaded({url, result}) })
      .catch(() => { if (!controller.signal.aborted) setLoaded({url}) })
    return () => controller.abort()
  }, [id, url])
  const current = loaded?.url === url ? loaded : undefined
  return {result: current?.result, url, error: !!current && !current.result}
}

function kindLabel(question: Question) {
  if (question.kind === 'scale') {
    const range = scaleRange(question)
    return `Rating question ${range.min}–${range.max}`
  }
  if (question.kind === 'choice') return 'Choice question'
  return 'Open-ended question'
}

export function SurveyQuestionsField({path, readOnly}: {path: string; readOnly?: boolean}) {
  const {id} = useDocumentInfo()
  const {value, setValue} = useField<Question[] | null>({path})
  const {result, error} = useSurveyReport(id)
  const isAfter = path.endsWith('surveyQuestionsAfter')
  const questions = value ?? (isAfter ? [] : defaultQuestions)
  const locked = Boolean(readOnly || (id && (!result || result.locked)))

  function replace(index: number, question: Question) {
    setValue(questions.map((item, i) => i === index ? question : item))
  }

  function move(index: number, offset: number) {
    const reordered = [...questions]
    const destination = index + offset
    reordered[index] = questions[destination]
    reordered[destination] = questions[index]
    setValue(reordered)
  }

  return <fieldset dir="ltr" disabled={locked} style={{marginBlock: '1rem', padding: '1rem'}}>
    <legend>{isAfter ? 'Closing survey questions' : 'Opening survey questions'}</legend>
    {isAfter && <p>If empty, the closing survey reuses opening questions. Matching rating questions are compared across both stages.</p>}
    {result?.locked && <p>Questions cannot be changed after responses are received.</p>}
    {error && <p role="alert">Could not check whether questions can be edited.</p>}
    {id && !result && !error && <p role="status">Loading…</p>}
    {questions.map((question, i) => <fieldset key={i} style={{padding: '0.75rem', marginBlock: '0.75rem'}}>
      <legend>{kindLabel(question)}</legend>
      <label>Question text <input dir="auto" value={question.label} maxLength={300} onChange={e => replace(i, {...question, label: e.target.value})} /></label>
      <label> Matching key (optional) <input dir="ltr" value={question.key ?? ''} maxLength={80} onChange={e => replace(i, {...question, key: e.target.value || undefined})} /></label>
      <label> <input type="checkbox" checked={questionRequired(question)} onChange={e => replace(i, {...question, required: e.target.checked})} /> Required</label>
      {question.kind === 'scale' && <>
        <label> Low-score label <input dir="auto" value={question.low} maxLength={80} onChange={e => replace(i, {...question, low: e.target.value})} /></label>
        <label> High-score label <input dir="auto" value={question.high} maxLength={80} onChange={e => replace(i, {...question, high: e.target.value})} /></label>
        <label> Minimum <input type="number" min={0} max={10} value={scaleRange(question).min} onChange={e => replace(i, {...question, min: Number(e.target.value)})} /></label>
        <label> Maximum <input type="number" min={0} max={10} value={scaleRange(question).max} onChange={e => replace(i, {...question, max: Number(e.target.value)})} /></label>
      </>}
      {question.kind === 'choice' && <>
        <label> Placeholder <input dir="auto" value={question.placeholder ?? ''} maxLength={80} onChange={e => replace(i, {...question, placeholder: e.target.value || undefined})} /></label>
        <label> Options (one per line)
          <textarea dir="auto" rows={4} value={question.options.join('\n')}
            onChange={e => replace(i, {...question, options: e.target.value.split('\n')})} />
        </label>
      </>}
      {question.kind === 'text' && <label> Help text (optional) <input dir="auto" value={question.help ?? ''} maxLength={300} onChange={e => replace(i, {...question, help: e.target.value || undefined})} /></label>}
      <p>
        <button type="button" disabled={i === 0} onClick={() => move(i, -1)}>Move up</button>{' '}
        <button type="button" disabled={i === questions.length - 1} onClick={() => move(i, 1)}>Move down</button>{' '}
        <button type="button" disabled={question.kind === 'scale' && questions.filter(q => q.kind === 'scale').length === 1}
          onClick={() => setValue(questions.filter((_, index) => i !== index))}>Remove</button>
      </p>
    </fieldset>)}
    <button type="button" disabled={questions.length >= 20} onClick={() => setValue([...questions, {kind: 'scale', label: '', low: '', high: '', min: 1, max: 5, required: true}])}>Add rating question</button>{' '}
    <button type="button" disabled={questions.length >= 20} onClick={() => setValue([...questions, {kind: 'choice', label: '', options: ['', ''], placeholder: 'בחירה', required: false}])}>Add choice question</button>{' '}
    <button type="button" disabled={questions.length >= 20} onClick={() => setValue([...questions, {kind: 'text', label: '', required: false}])}>Add open-ended question</button>
  </fieldset>
}

const number = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 2})
const percent = new Intl.NumberFormat('en-GB', {style: 'percent', maximumFractionDigits: 1})
const format = (value: number | null) => value === null ? '—' : number.format(value)

function SurveyReportPanel({id}: {id: string | number}) {
  const {result, url, error} = useSurveyReport(id)
  return <section dir="ltr" style={{paddingBlock: '1rem'}}>
    <h3>Course survey results</h3>
    {error && <p role="alert">Could not load survey results. Try again.</p>}
    {!result && !error && <p role="status">Loading survey results…</p>}
    {result && <>
      <a href={url + '&export=csv'}>Export results to CSV</a>
      <p>Before course: {result.before.count} of {result.eligible} ({result.before.rate === null ? '—' : percent.format(result.before.rate)})</p>
      <p>After course: {result.after.count} of {result.eligible} ({result.after.rate === null ? '—' : percent.format(result.after.rate)})</p>
      {result.questions.map((question, i) => <section key={i} style={{overflowX: 'auto', marginBlock: '1rem'}}>
        <h4><bdi data-admin-content="authored">{question.label}</bdi>{'stage' in question && question.stage ? ` (${question.stage === 'after' ? 'Closing only' : 'Opening only'})` : ''}</h4>
        {question.kind === 'scale' && 'paired' in question ? <>
          <table style={{borderSpacing: '1rem 0.2rem'}}>
            <thead><tr>{['Respondents', 'Opening average', 'Closing average', 'Change'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{([[`Both stages (${question.pairedCount})`, question.paired], ['All respondents', question.all]] as const)
              .map(([label, metrics]) => <tr key={label}><th scope="row">{label}</th><td>{format(metrics.before)}</td><td>{format(metrics.after)}</td><td><bdi>{format(metrics.delta)}</bdi></td></tr>)}</tbody>
          </table>
          <table style={{borderSpacing: '1rem 0.2rem'}}>
            <caption>Score distribution</caption>
            <thead><tr><th scope="col">Stage</th>{question.scores.map(score => <th key={score} scope="col">{score}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">Before</th>{question.beforeDistribution.map((count, i) => <td key={i}>{count}</td>)}</tr>
              <tr><th scope="row">After</th>{question.afterDistribution.map((count, i) => <td key={i}>{count}</td>)}</tr>
            </tbody>
          </table>
        </> : 'answers' in question ? (question.answers.length ? <ul>
          {question.answers.map(answer => <li key={answer.email}><bdi data-admin-content="authored">{answer.name}</bdi> (<bdi>{answer.email}</bdi>)
            {answer.before && <p style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>Before: <bdi data-admin-content="authored">{answer.before}</bdi></p>}
            {answer.after && <p style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>After: <bdi data-admin-content="authored">{answer.after}</bdi></p>}
          </li>)}
        </ul> : <p>No responses.</p>) : null}
      </section>)}
    </>}
  </section>
}

export function CourseSurveyReport() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  return user?.role === 'admin' && id ? <SurveyReportPanel key={id} id={id} /> : null
}
