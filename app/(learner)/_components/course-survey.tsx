'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import FormControl from '@mui/material/FormControl'
import FormHelperText from '@mui/material/FormHelperText'
import FormLabel from '@mui/material/FormLabel'
import LinearProgress from '@mui/material/LinearProgress'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Select from '@mui/material/Select'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { questionRequired, resolveEnvelope, scaleRange, type Envelope, type Question, type Stage } from '../../../surveys/domain'
import { continueSurvey } from './course-survey-navigation'
import {
  emptySurveyValues, missingSurveyAnswers, surveyPayload, surveyProgress, surveySummaryHeading, type SurveyValue,
} from './course-survey-form'

const fieldId = (stage: string, index: number) => `survey-field-${stage}-${index}`
const labelStyle = {color: 'var(--ink)', fontWeight: 700, fontSize: 'var(--fs-control)', lineHeight: 1.5}
const fieldsetStyle = {border: 0, p: 0, m: 0, minWidth: 0}
const focusRing = {
  '&.Mui-focusVisible, &:has(input:focus-visible)': {
    outline: '3px solid var(--tds-focus-ring, var(--learner-focus-fallback))', outlineOffset: '3px', borderRadius: 'var(--r-lg)',
  },
}

function Pill({score, selected}: {score: number; selected: boolean}) {
  return <Box aria-hidden="true" sx={{
    width: 44, height: 44, minWidth: 44, minHeight: 44, borderRadius: 'var(--r-lg)',
    display: 'grid', placeItems: 'center', fontSize: 'var(--fs-control)', fontWeight: 700,
    border: '1px solid', borderColor: selected ? 'var(--gold)' : 'var(--line-paper)',
    bgcolor: selected ? 'var(--gold)' : 'var(--paper-2)',
    color: selected ? 'var(--on-gold)' : 'var(--ink)',
  }}>{score}</Box>
}

export function CourseSurvey({courseId, stage, questions, version, allowSkip, envelope, preview, assignment, onComplete}: {
  courseId: number; stage: Stage; questions: Question[]; version: string; allowSkip?: boolean; envelope?: Envelope | null; preview?: boolean; assignment?: number; onComplete?: () => void
}) {
  const formId = assignment ? `${stage}-${assignment}` : stage
  const router = useRouter()
  const [values, setValues] = useState<SurveyValue[]>(() => emptySurveyValues(questions))
  const [invalid, setInvalid] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [thanks, setThanks] = useState(false)
  const sending = useRef(false)
  const copy = resolveEnvelope(stage, envelope)
  const progress = surveyProgress(questions, values)
  const missing = missingSurveyAnswers(questions, values).filter(issue => invalid[issue.index])

  function refreshPlacement() {
    onComplete?.()
    router.refresh()
  }

  function setField(index: number, value: SurveyValue) {
    setValues(current => current.map((old, i) => i === index ? value : old))
    setInvalid(current => {
      if (!current[index]) return current
      const next = {...current}
      delete next[index]
      return next
    })
    if (error) setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    const skip = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'skip'
    if (!skip) {
      const issues = missingSurveyAnswers(questions, values)
      if (issues.length) {
        setInvalid(issues.reduce<Record<number, string>>((acc, issue) => {
          acc[issue.index] = issue.message
          return acc
        }, {}))
        setError('')
        const first = document.getElementById(fieldId(formId, issues[0].index))
        if (first) {
          // A rating field id belongs to the RadioGroup container; focus a radio instead.
          const focusTarget = first.querySelector<HTMLInputElement>('input[type="radio"]:checked')
            ?? first.querySelector<HTMLInputElement>('input[type="radio"]')
            ?? first
          first.scrollIntoView({block: 'center', behavior: 'smooth'})
          focusTarget.focus({preventScroll: true})
        }
        return
      }
    }
    setInvalid({})
    
    if (preview) {
      // Preview mode: run validation, then show thank-you state without network request.
      // Skip is not offered in preview mode, so we always show thanks if validation passes.
      sending.current = true
      setBusy(true)
      setError('')
      // Simulate a brief delay for UX, then show thanks.
      setTimeout(() => {
        setThanks(true)
        sending.current = false
        setBusy(false)
      }, 300)
      return
    }
    
    sending.current = true
    setBusy(true)
    setError('')
    let succeeded = false
    try {
      const response = await fetch(assignment ? '/admin/api/survey-placement-submit' : '/admin/api/survey-submit', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...surveyPayload({courseId, stage, version, questions, values, skip}), ...(assignment ? {assignment} : {})}),
      })
      if (response.status === 409) {
        setError('השאלות עודכנו. יש לטעון את הדף מחדש לפני השליחה.')
        return
      }
      if (!response.ok) throw new Error('Survey submission failed')
      succeeded = true
      if (!skip && copy.thanks) setThanks(true)
      else if (assignment) refreshPlacement()
      else if (!skip && stage === 'after') continueSurvey(router, stage, courseId)
      else router.refresh()
    } catch {
      setError('לא ניתן לשמור את הסקר כרגע. אפשר לנסות שוב.')
    } finally {
      // Stay locked after success so a second submit cannot fire during refresh.
      if (!succeeded) {
        sending.current = false
        setBusy(false)
      }
    }
  }

  if (thanks) {
    return <Paper component="section" id={`survey-${formId}-thanks`} dir="rtl" variant="outlined" sx={{p: {xs: 2, sm: 3}, mb: 3}}>
      <Typography component="h2" variant="h5" sx={{whiteSpace: 'pre-wrap'}}>{copy.thanks}</Typography>
      <Button type="button" variant="contained" sx={{mt: 2, minHeight: 44}}
        onClick={() => assignment ? refreshPlacement() : continueSurvey(router, stage, courseId)}>המשך</Button>
    </Paper>
  }

  return <Paper component="section" id={`survey-${formId}`} dir="rtl" aria-labelledby={`survey-heading-${formId}`}
    variant="outlined" sx={{p: {xs: 2, sm: 3}, mb: 3}}>
    <Typography id={`survey-heading-${formId}`} component="h2" variant="h5">{copy.title}</Typography>
    {copy.intro && <Typography sx={{mt: 1, whiteSpace: 'pre-wrap'}}>{copy.intro}</Typography>}
    <Stack component="form" spacing={2} onSubmit={submit} noValidate sx={{mt: 2}}>
      {progress.show && <Box>
        <Typography component="p" role="status" sx={{fontSize: 'var(--fs-small)', color: 'var(--ink-muted)'}}>{progress.label}</Typography>
        <LinearProgress variant="determinate" value={progress.percent} aria-label={progress.label} sx={{mt: 0.75, height: 8, borderRadius: 'var(--r-lg)'}} />
      </Box>}
      {missing.length > 0 && <Alert severity="error" tabIndex={-1} role="alert" sx={{'& ul': {m: 0, pr: 2}}}>
        <Typography component="p" sx={{fontWeight: 700}}>{surveySummaryHeading}</Typography>
        <Box component="ul" sx={{m: 0, pr: 2}}>
          {missing.map(issue => <li key={issue.index}>{issue.label}</li>)}
        </Box>
      </Alert>}
      {error && <Alert severity="error">{error}</Alert>}
      {questions.map((question, i) => {
        const required = questionRequired(question)
        const labelId = `survey-label-${formId}-${i}`
        const optionalId = `survey-optional-${formId}-${i}`
        const errorId = `survey-error-${formId}-${i}`
        const endsId = `survey-ends-${formId}-${i}`
        const helperId = `${fieldId(formId, i)}-helper`
        const helper = question.kind === 'text'
          ? [question.help, !required ? '(רשות)' : ''].filter(Boolean).join(' ') : ''
        const describedBy = [optionalId, endsId, errorId, helperId].filter(id => {
          if (id === optionalId) return !required
          if (id === endsId) return question.kind === 'scale'
          if (id === errorId) return !!invalid[i]
          return !!helper && !invalid[i]
        }).join(' ')
        if (question.kind === 'scale') {
          const range = scaleRange(question)
          return <FormControl component="fieldset" key={i} sx={fieldsetStyle}>
            <FormLabel component="legend" id={labelId} sx={labelStyle}>{question.label}</FormLabel>
            {!required && <FormHelperText id={optionalId} sx={{mx: 0, mt: 0.25}}>(רשות)</FormHelperText>}
            <Box sx={{display: 'inline-flex', flexDirection: 'column', maxWidth: '100%', alignSelf: 'flex-start'}}>
              <RadioGroup row role="radiogroup" name={`survey-${formId}-${i}`} id={fieldId(formId, i)} tabIndex={-1}
                aria-labelledby={labelId} aria-describedby={describedBy} aria-invalid={!!invalid[i]} aria-required={required}
                value={typeof values[i] === 'number' ? values[i] : ''}
                onChange={event => setField(i, Number(event.target.value))}
                sx={{flexWrap: 'wrap', gap: 1, my: 0.5}}>
                {range.scores.map(score => <Radio key={score} value={score} checked={values[i] === score} disableRipple
                  icon={<Pill score={score} selected={false} />} checkedIcon={<Pill score={score} selected />}
                  slotProps={{input: {'aria-label': String(score), 'aria-describedby': describedBy, 'aria-invalid': !!invalid[i]}}}
                  sx={{p: 0, m: 0, '& .MuiRadio-icon': {m: 0}, ...focusRing}} />)}
              </RadioGroup>
              <Box id={endsId} sx={{display: 'flex', justifyContent: 'space-between', gap: 1, color: 'var(--ink-muted)'}}>
                <Typography component="span" variant="caption">{range.min} – {question.low}</Typography>
                <Typography component="span" variant="caption">{range.max} – {question.high}</Typography>
              </Box>
            </Box>
            {invalid[i] && <FormHelperText id={errorId} error sx={{mx: 0}}>{invalid[i]}</FormHelperText>}
          </FormControl>
        }
        if (question.kind === 'choice') {
          return <FormControl component="fieldset" key={i} sx={fieldsetStyle}>
            <FormLabel component="legend" id={labelId} sx={labelStyle}>{question.label}</FormLabel>
            {!required && <FormHelperText id={optionalId} sx={{mx: 0, mt: 0.25}}>(רשות)</FormHelperText>}
            <Select fullWidth displayEmpty required={required} error={!!invalid[i]} labelId={labelId} id={fieldId(formId, i)}
              aria-describedby={describedBy}
              value={typeof values[i] === 'string' ? values[i] : ''}
              onChange={event => setField(i, event.target.value)}
              renderValue={value => value ? String(value) : question.placeholder || 'בחירה'}
              sx={{mt: 0.5, minHeight: 44, bgcolor: 'var(--paper)',
                '& .MuiSelect-select': {minHeight: 44, display: 'flex', alignItems: 'center', py: 1}}}>
              <MenuItem value="">{question.placeholder || 'בחירה'}</MenuItem>
              {question.options.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </Select>
            {invalid[i] && <FormHelperText id={errorId} error sx={{mx: 0}}>{invalid[i]}</FormHelperText>}
          </FormControl>
        }
        return <FormControl component="fieldset" key={i} sx={fieldsetStyle}>
          <FormLabel component="legend" id={labelId} sx={labelStyle}>{question.label}</FormLabel>
          <TextField id={fieldId(formId, i)} value={typeof values[i] === 'string' ? values[i] : ''}
            onChange={event => setField(i, event.target.value)} fullWidth multiline minRows={3}
            error={!!invalid[i]} helperText={invalid[i] || helper}
            slotProps={{htmlInput: {'aria-labelledby': labelId, 'aria-describedby': describedBy,
              'aria-required': required, maxLength: 2000},
              formHelperText: {id: invalid[i] ? errorId : helperId}}}
            sx={{mt: 0.5}} />
        </FormControl>
      })}
      <Box sx={{position: {xs: 'sticky', sm: 'static'}, bottom: 0, zIndex: 1, mt: 1,
        mx: {xs: -2, sm: 0}, px: {xs: 2, sm: 0}, py: 1.5,
        pb: {xs: 'calc(12px + env(safe-area-inset-bottom))', sm: 1.5},
        bgcolor: 'var(--paper)', borderTop: {xs: '1px solid', sm: 0}, borderColor: 'var(--line-paper)'}}>
        <Stack direction="row" sx={{flexWrap: 'wrap', gap: 1}}>
          <Button type="submit" variant="contained" disabled={busy} sx={{minHeight: 44, flex: '1 1 auto'}}
            endIcon={busy ? <CircularProgress size={18} color="inherit" aria-hidden="true" /> : undefined}>
            {busy ? 'שולח…' : copy.submitLabel}
          </Button>
          {allowSkip && !preview && <Button type="submit" value="skip" formNoValidate disabled={busy}
            sx={{minHeight: 44, flex: '1 1 auto'}}>{assignment ? 'המשך' : 'דילוג והמשך לקורס'}</Button>}
        </Stack>
      </Box>
    </Stack>
  </Paper>
}
