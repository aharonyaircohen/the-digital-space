import { headers } from 'next/headers'
import config from '@payload-config'
import { getPayload } from 'payload'
import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { SurveyAnswerForm, type SurveyAnswerState } from './survey-answer-form'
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
      async function send(_previous: SurveyAnswerState, form: FormData): Promise<SurveyAnswerState> {
        'use server'
        if (!surveyNativePilotEnabled()) return 'unavailable'
        const scores = form.getAll('score')
        if (scores.length !== 1 || typeof scores[0] !== 'string' || !/^[1-5]$/.test(scores[0])) return 'invalid'
        try {
          const payload = await getPayload({ config })
          return await submitNativeSurvey(payload, new Headers(await headers()), {
            assignmentId: assignment, score: Number(scores[0]),
          })
        } catch {
          return 'retry'
        }
      }
      return <Box key={card.id} sx={{ border: 1, borderColor: 'divider', p: 2, borderRadius: 2 }}>
        <Typography component="h3" variant="subtitle1">{card.label}</Typography>
        {card.submitted ? <Typography role="status">התשובה התקבלה</Typography> :
          <SurveyAnswerForm action={send} question={card.question} />}
      </Box>
    })}
  </Stack>
}
