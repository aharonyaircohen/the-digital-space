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
    return `שאלת דירוג ${range.min}–${range.max}`
  }
  if (question.kind === 'choice') return 'שאלת בחירה (רשימה)'
  return 'שאלה פתוחה'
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

  return <fieldset dir="rtl" disabled={locked} style={{marginBlock: '1rem', padding: '1rem'}}>
    <legend>{isAfter ? 'שאלות סקר הסיום' : 'שאלות סקר הפתיחה'}</legend>
    {isAfter && <p>אם הרשימה ריקה, סקר הסיום משתמש בשאלות הפתיחה. שאלות דירוג זהות בשני הסקרים יושוו לפני ואחרי.</p>}
    {result?.locked && <p>שינוי השאלות נעול לאחר קבלת תשובות.</p>}
    {error && <p role="alert">לא ניתן לבדוק אם אפשר לערוך את השאלות.</p>}
    {id && !result && !error && <p role="status">טעינה…</p>}
    {questions.map((question, i) => <fieldset key={i} style={{padding: '0.75rem', marginBlock: '0.75rem'}}>
      <legend>{kindLabel(question)}</legend>
      <label>נוסח השאלה <input value={question.label} maxLength={300} onChange={e => replace(i, {...question, label: e.target.value})} /></label>
      <label> מפתח זיווג (רשות) <input value={question.key ?? ''} maxLength={80} onChange={e => replace(i, {...question, key: e.target.value || undefined})} /></label>
      <label> <input type="checkbox" checked={questionRequired(question)} onChange={e => replace(i, {...question, required: e.target.checked})} /> חובה</label>
      {question.kind === 'scale' && <>
        <label> תווית לציון הנמוך <input value={question.low} maxLength={80} onChange={e => replace(i, {...question, low: e.target.value})} /></label>
        <label> תווית לציון הגבוה <input value={question.high} maxLength={80} onChange={e => replace(i, {...question, high: e.target.value})} /></label>
        <label> מ־ <input type="number" min={0} max={10} value={scaleRange(question).min} onChange={e => replace(i, {...question, min: Number(e.target.value)})} /></label>
        <label> עד <input type="number" min={0} max={10} value={scaleRange(question).max} onChange={e => replace(i, {...question, max: Number(e.target.value)})} /></label>
      </>}
      {question.kind === 'choice' && <>
        <label> מציין מקום <input value={question.placeholder ?? ''} maxLength={80} onChange={e => replace(i, {...question, placeholder: e.target.value || undefined})} /></label>
        <label> אפשרויות (שורה לכל אפשרות)
          <textarea rows={4} value={question.options.join('\n')}
            onChange={e => replace(i, {...question, options: e.target.value.split('\n')})} />
        </label>
      </>}
      {question.kind === 'text' && <label> טקסט עזרה (רשות) <input value={question.help ?? ''} maxLength={300} onChange={e => replace(i, {...question, help: e.target.value || undefined})} /></label>}
      <p>
        <button type="button" disabled={i === 0} onClick={() => move(i, -1)}>העברה למעלה</button>{' '}
        <button type="button" disabled={i === questions.length - 1} onClick={() => move(i, 1)}>העברה למטה</button>{' '}
        <button type="button" disabled={question.kind === 'scale' && questions.filter(q => q.kind === 'scale').length === 1}
          onClick={() => setValue(questions.filter((_, index) => i !== index))}>הסרה</button>
      </p>
    </fieldset>)}
    <button type="button" disabled={questions.length >= 20} onClick={() => setValue([...questions, {kind: 'scale', label: '', low: '', high: '', min: 1, max: 5, required: true}])}>הוספת שאלת דירוג</button>{' '}
    <button type="button" disabled={questions.length >= 20} onClick={() => setValue([...questions, {kind: 'choice', label: '', options: ['', ''], placeholder: 'בחירה', required: false}])}>הוספת שאלת בחירה</button>{' '}
    <button type="button" disabled={questions.length >= 20} onClick={() => setValue([...questions, {kind: 'text', label: '', required: false}])}>הוספת שאלה פתוחה</button>
  </fieldset>
}

const number = new Intl.NumberFormat('he-IL', {maximumFractionDigits: 2})
const percent = new Intl.NumberFormat('he-IL', {style: 'percent', maximumFractionDigits: 1})
const format = (value: number | null) => value === null ? '—' : number.format(value)

function SurveyReportPanel({id}: {id: string | number}) {
  const {result, url, error} = useSurveyReport(id)
  return <section dir="rtl" style={{paddingBlock: '1rem'}}>
    <h3>תוצאות סקר הקורס</h3>
    {error && <p role="alert">לא ניתן לטעון את תוצאות הסקר.</p>}
    {!result && !error && <p role="status">טוענים את תוצאות הסקר…</p>}
    {result && <>
      <a href={url + '&export=csv'}>ייצוא תוצאות ל-CSV</a>
      <p>לפני הקורס: {result.before.count} מתוך {result.eligible} ({result.before.rate === null ? '—' : percent.format(result.before.rate)})</p>
      <p>אחרי הקורס: {result.after.count} מתוך {result.eligible} ({result.after.rate === null ? '—' : percent.format(result.after.rate)})</p>
      {result.questions.map((question, i) => <section key={i} style={{overflowX: 'auto', marginBlock: '1rem'}}>
        <h4>{question.label}{'stage' in question && question.stage ? ` (${question.stage === 'after' ? 'סיום בלבד' : 'פתיחה בלבד'})` : ''}</h4>
        {question.kind === 'scale' && 'paired' in question ? <>
          <table style={{borderSpacing: '1rem 0.2rem'}}>
            <thead><tr>{['משיבים', 'ממוצע לפני', 'ממוצע אחרי', 'שינוי'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{([[`ענו בשני השלבים (${question.pairedCount})`, question.paired], ['כל המשיבים', question.all]] as const)
              .map(([label, metrics]) => <tr key={label}><th scope="row">{label}</th><td>{format(metrics.before)}</td><td>{format(metrics.after)}</td><td><bdi>{format(metrics.delta)}</bdi></td></tr>)}</tbody>
          </table>
          <table style={{borderSpacing: '1rem 0.2rem'}}>
            <caption>התפלגות ציונים</caption>
            <thead><tr><th scope="col">שלב</th>{question.scores.map(score => <th key={score} scope="col">{score}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">לפני</th>{question.beforeDistribution.map((count, i) => <td key={i}>{count}</td>)}</tr>
              <tr><th scope="row">אחרי</th>{question.afterDistribution.map((count, i) => <td key={i}>{count}</td>)}</tr>
            </tbody>
          </table>
        </> : 'answers' in question ? (question.answers.length ? <ul>
          {question.answers.map(answer => <li key={answer.email}>{answer.name} (<bdi>{answer.email}</bdi>)
            {answer.before && <p style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>לפני: {answer.before}</p>}
            {answer.after && <p style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>אחרי: {answer.after}</p>}
          </li>)}
        </ul> : <p>אין תשובות.</p>) : null}
      </section>)}
    </>}
  </section>
}

export function CourseSurveyReport() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  return user?.role === 'admin' && id ? <SurveyReportPanel key={id} id={id} /> : null
}
