'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { questionRequired, resolveEnvelope, scaleRange, type Envelope, type Question, type Stage } from '../../../surveys/domain'

export function CourseSurvey({courseId, stage, questions, version, allowSkip, envelope}: {
  courseId: number; stage: Stage; questions: Question[]; version: string; allowSkip?: boolean; envelope?: Envelope | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [thanks, setThanks] = useState(false)
  const sending = useRef(false)
  const copy = resolveEnvelope(stage, envelope)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const skip = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'skip'
    const values = new FormData(event.currentTarget)
    const answers = questions.map((question, i) => {
      const raw = values.get(String(i))
      if (question.kind === 'scale') return raw === null || raw === '' ? null : Number(raw)
      return typeof raw === 'string' ? raw : ''
    })
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/admin/api/survey-submit', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({courseId, stage, version, answers, skip}),
      })
      if (response.status === 409) {
        setError('השאלות עודכנו. יש לטעון את הדף מחדש לפני השליחה.')
        return
      }
      if (!response.ok) throw new Error('Survey submission failed')
      if (!skip && copy.thanks) setThanks(true)
      else router.refresh()
    } catch {
      setError('לא ניתן לשמור את הסקר כרגע. אפשר לנסות שוב.')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  if (thanks) {
    return <Paper component="section" id={`survey-${stage}-thanks`} dir="rtl" variant="outlined" sx={{p: {xs: 2, sm: 3}, mb: 3}}>
      <Typography component="h2" variant="h5" sx={{whiteSpace: 'pre-wrap'}}>{copy.thanks}</Typography>
      <Button type="button" variant="contained" sx={{mt: 2, minHeight: 44}} onClick={() => router.refresh()}>המשך</Button>
    </Paper>
  }

  return <Paper component="section" id={`survey-${stage}`} dir="rtl" aria-labelledby={`survey-heading-${stage}`}
    variant="outlined" sx={{p: {xs: 2, sm: 3}, mb: 3}}>
    <Typography id={`survey-heading-${stage}`} component="h2" variant="h5">{copy.title}</Typography>
    {copy.intro && <Typography sx={{mt: 1, whiteSpace: 'pre-wrap'}}>{copy.intro}</Typography>}
    <Stack component="form" spacing={2} onSubmit={submit} sx={{mt: 2}}>
      {questions.map((question, i) => {
        const required = questionRequired(question)
        if (question.kind === 'scale') {
          const range = scaleRange(question)
          return <fieldset key={i} style={{minWidth: 0}}>
            <legend>{question.label}{required ? '' : ' (רשות)'}</legend>
            <div style={{display: 'flex', flexWrap: 'wrap', gap: 4}}>
              {range.scores.map(score => <label key={score} style={{minHeight: 44, minWidth: 44, display: 'inline-flex', alignItems: 'center', gap: 4}}>
                <input type="radio" name={String(i)} value={score} required={required} aria-describedby={`scale-help-${stage}-${i}`} />{score}
              </label>)}
            </div>
            <div id={`scale-help-${stage}-${i}`}>{range.min} – {question.low} · {range.max} – {question.high}</div>
          </fieldset>
        }
        if (question.kind === 'choice') {
          return <label key={i} style={{display: 'block'}}>{question.label}{required ? '' : ' (רשות)'}
            <select name={String(i)} required={required} defaultValue="" style={{display: 'block', width: '100%', minHeight: 44, font: 'inherit', marginTop: 4}}>
              <option value="" disabled={required}>{question.placeholder || 'בחירה'}</option>
              {question.options.map(option => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        }
        return <label key={i}>{question.label}{required ? '' : ' (רשות)'}
          {question.help && <div style={{fontSize: 14, margin: '4px 0'}}>{question.help}</div>}
          <textarea name={String(i)} maxLength={2000} rows={3} required={required} style={{display: 'block', width: '100%', font: 'inherit'}} />
        </label>
      })}
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction="row" sx={{flexWrap: 'wrap', gap: 1}}>
        <Button type="submit" variant="contained" disabled={busy} sx={{minHeight: 44}}>{copy.submitLabel}</Button>
        {allowSkip && <Button type="submit" value="skip" formNoValidate disabled={busy} sx={{minHeight: 44}}>דילוג והמשך לקורס</Button>}
      </Stack>
    </Stack>
  </Paper>
}
