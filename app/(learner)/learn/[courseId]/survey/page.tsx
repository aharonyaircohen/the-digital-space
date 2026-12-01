import type { Metadata } from 'next'
import Alert from '@mui/material/Alert'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { resolvePreviewStage, type Question, type Envelope, type Stage } from '../../../../../surveys/domain'
import { readLearnerSurvey, readSurveyPreview, version } from '../../../../../surveys/postgres'
import { CourseSurvey } from '../../../_components/course-survey'
import { enrolledCourse, learnerSession, parseId } from '../../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../../_components/portal-frame'
import { isExactPreviewQuery } from './preview-query'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {title: 'שאלון'}

const dateFormat = new Intl.DateTimeFormat('he-IL', {timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric'})
const timeFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export default async function SurveyPage({params, searchParams}: {params: Promise<{courseId: string}>; searchParams: Promise<Record<string, string | string[] | undefined>>}) {
  const id = parseId((await params).courseId)
  const allSearchParams = await searchParams
  const courseHref = `/learn/${id}`

  // Reconstruct the full query string from all search params to pass through learnerReturn validation.
  const searchParamsEntries = Object.entries(allSearchParams).flatMap(([key, value]) =>
    Array.isArray(value) ? value.map(v => [key, v]) : value !== undefined ? [[key, value]] : []
  )
  const fullQueryString = searchParamsEntries.length > 0 ? '?' + new URLSearchParams(searchParamsEntries).toString() : ''
  const requestedPath = `${courseHref}/survey${fullQueryString}`
  const session = await learnerSession(requestedPath)
  const course = await enrolledCourse(session, id)
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)

  // Determine preview mode: only for test users (learner, not disabled, testUser === true) who are enrolled,
  // AND only when the raw query is exactly "preview=before" or "preview=after" (no extra keys, no duplicates).
  const previewParam = allSearchParams.preview
  const previewValue = isExactPreviewQuery(allSearchParams) ? (typeof previewParam === 'string' ? previewParam : null) : null
  const previewStage = previewValue ? resolvePreviewStage(previewValue, session.user) : null
  const isPreview = previewStage !== null

  let questions: Question[] | null = null
  let envelope: Envelope | null = null
  let stage: Stage | null = null
  let versionHash: string | null = null
  let allowSkip = false

  if (isPreview) {
    // Preview mode: use current configured questions/envelope, ignore stage status, dates, and previous answers.
    const preview = await readSurveyPreview(session.payload.db.pool, course.id)
    if (preview) {
      stage = previewStage
      questions = stage === 'before' ? preview.beforeQuestions : preview.afterQuestions
      envelope = stage === 'before' ? preview.beforeEnvelope : preview.afterEnvelope
      // Generate a version hash for the current questions (used for validation, but submit is skipped in preview).
      versionHash = version(questions)
      allowSkip = false // Skip is not offered in preview mode
    }
  } else if (survey) {
    // Normal mode: existing logic.
    stage = survey.showBefore ? 'before' : survey.showAfter ? 'after' : null
    if (stage) {
      questions = stage === 'before' ? survey.beforeQuestions : survey.afterQuestions
      versionHash = survey.versions[stage]
      envelope = survey.envelopes[stage]
      allowSkip = stage === 'before' && survey.allowSkip
    }
  }

  return <PortalFrame signedIn courseLabel={course.title}>
    <BackTo href={courseHref}>חזרה לעמוד הקורס</BackTo>
    {stage && questions ? <>
      <PageHeading eyebrow="קורס" title={course.title} />
      {isPreview && <Alert severity="info" sx={{mb: 2}}>תצוגה מקדימה למשתמש בדיקה. התשובות לא נשמרות ולא נספרות.</Alert>}
      <CourseSurvey key={stage} courseId={course.id} stage={stage}
        questions={questions}
        version={versionHash!} allowSkip={allowSkip}
        envelope={envelope} preview={isPreview} />
    </> : <>
      <PageHeading title="השאלון עדיין לא נפתח" />
      <Paper variant="outlined" sx={{p: {xs: 2, sm: 3}, maxWidth: 600}}>
        <Typography>הוא יופיע כאן כשייפתח. בינתיים אפשר לחזור לעמוד הקורס.</Typography>
      </Paper>
    </>}
  </PortalFrame>
}
