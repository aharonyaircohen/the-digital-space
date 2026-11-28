'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { scores, type Question, type Stage } from '../../../surveys/domain'

export function CourseSurvey({courseId, stage, questions, version, allowSkip}: {
  courseId: number; stage: Stage; questions: Question[]; version: string; allowSkip?: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sending = useRef(false)
  const heading = stage === 'before' ? 'סקר לפני תחילת הקורס' : 'סקר לאחר סיום הקורס'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const skip = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'skip'
    const values = new FormData(event.currentTarget)
    const answers = questions.map(({kind}, i) => kind === 'scale' ? Number(values.get(String(i))) : values.get(String(i)))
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
      router.refresh()
    } catch {
      setError('לא ניתן לשמור את הסקר כרגע. אפשר לנסות שוב.')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return <Paper component="section" id={`survey-${stage}`} dir="rtl" aria-labelledby={`survey-heading-${stage}`}
    variant="outlined" sx={{p: {xs: 2, sm: 3}, mb: 3}}>
    <Typography id={`survey-heading-${stage}`} component="h2" variant="h5">{heading}</Typography>
    <Stack component="form" spacing={2} onSubmit={submit} sx={{mt: 2}}>
      {questions.map((question, i) => question.kind === 'scale'
        ? <fieldset key={i} style={{minWidth: 0}}>
          <legend>{question.label}</legend>
          <div style={{display: 'flex', flexWrap: 'wrap', gap: 4}}>
            {scores.map(score => <label key={score} style={{minHeight: 44, minWidth: 44, display: 'inline-flex', alignItems: 'center', gap: 4}}>
              <input type="radio" name={String(i)} value={score} required aria-describedby={`scale-help-${stage}-${i}`} />{score}
            </label>)}
          </div>
          <div id={`scale-help-${stage}-${i}`}>1 – {question.low} · 5 – {question.high}</div>
        </fieldset>
        : <label key={i}>{question.label} (רשות)
          <textarea name={String(i)} maxLength={2000} rows={3} style={{display: 'block', width: '100%', font: 'inherit'}} />
        </label>)}
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction="row" sx={{flexWrap: 'wrap', gap: 1}}>
        <Button type="submit" variant="contained" disabled={busy} sx={{minHeight: 44}}>שליחת הסקר</Button>
        {allowSkip && <Button type="submit" value="skip" formNoValidate disabled={busy} sx={{minHeight: 44}}>דילוג והמשך לקורס</Button>}
      </Stack>
    </Stack>
  </Paper>
}
