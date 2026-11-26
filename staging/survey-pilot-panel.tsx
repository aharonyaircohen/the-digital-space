import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { learnerSession } from '../app/(learner)/_components/learner-data'
import { readNativeSurveyCards, submitNativeSurvey, surveyNativePilotEnabled } from './survey-pilot-native'

export async function SurveyPilotPanel({ courseId }: { courseId: number }) {
  if (!surveyNativePilotEnabled()) return null
  const path = '/learn/' + courseId
  const session = await learnerSession(path)
  const cards = await readNativeSurveyCards(session.payload, new Headers(await headers()), courseId)
  if (!cards.length) return null

  return <Stack component="section" aria-label="שאלון משוב לקורס" sx={{ mt: 3, gap: 2 }} dir="rtl">
    <Typography component="h2" variant="h6">שאלון משוב לקורס</Typography>
    <Typography>סקר רשות מזוהה · בדיקה בנתוני דמה בלבד</Typography>
    {cards.map(card => {
      const assignment = card.id
      async function send(form: FormData) {
        'use server'
        if (!surveyNativePilotEnabled()) return
        const value = form.get('score')
        if (typeof value !== 'string' || !/^[1-5]$/.test(value)) return
        const current = await learnerSession(path)
        await submitNativeSurvey(current.payload, new Headers(await headers()), { assignmentId: assignment, score: Number(value) })
        revalidatePath(path)
      }
      return <Box key={card.id} sx={{ border: 1, borderColor: 'divider', p: 2, borderRadius: 2 }}>
        <Typography component="h3" variant="subtitle1">{card.label}</Typography>
        {card.submitted ? <Typography role="status">התשובה התקבלה</Typography> :
          <form action={send}>
            <Box component="fieldset" sx={{ m: 0, border: 0, p: 0 }}>
              <legend>{card.question}</legend>
              <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
                {[1,2,3,4,5].map(score => <Box component="label" key={score} sx={{ minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <input type="radio" name="score" value={score} required />{score}
                </Box>)}
              </Stack>
            </Box>
            <Button type="submit" variant="outlined" sx={{ minHeight: 44 }}>שליחת תשובה</Button>
          </form>}
      </Box>
    })}
  </Stack>
}
