'use client'
import { useActionState, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'

export type SurveyAnswerState = 'idle' | 'inserted' | 'duplicate' | 'invalid' | 'unavailable' | 'retry'
const feedback = {
  idle: '',
  inserted: 'התשובה התקבלה',
  duplicate: 'תשובה כבר התקבלה',
  invalid: 'יש לבחור תשובה אחת בין 1 ל־5.',
  unavailable: 'הסקר לא זמין כרגע. אפשר לחזור לקורס.',
  retry: 'לא הצלחנו לשמור את התשובה. כדאי לנסות שוב.',
} satisfies Record<SurveyAnswerState, string>

export function SurveyAnswerForm({ action, question }: {
  action: (previous: SurveyAnswerState, form: FormData) => Promise<SurveyAnswerState>
  question: string
}) {
  const [state, send, pending] = useActionState(action, 'idle')
  const [selected, setSelected] = useState<number | null>(null)
  const finished = state === 'inserted' || state === 'duplicate'
  return <form action={send} aria-busy={pending || undefined}>
    <Box component="fieldset" disabled={pending || finished} sx={{ m: 0, border: 0, p: 0 }}>
      <legend>{question}</legend>
      <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
        {[1, 2, 3, 4, 5].map(score => <Box component="label" key={score} sx={{ minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
          <input type="radio" name="score" value={score} checked={selected === score} onChange={() => setSelected(score)} required />{score}
        </Box>)}
      </Stack>
      <Button type="submit" variant="outlined" sx={{ minHeight: 44 }} disabled={pending || finished}>
        שליחת תשובה
      </Button>
    </Box>
    <Typography role="status">{pending ? 'התשובה נשלחת…' : feedback[state]}</Typography>
  </form>
}
