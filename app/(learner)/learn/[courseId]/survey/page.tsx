import type { Metadata } from 'next'
import Alert from '@mui/material/Alert'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { afterSurveyOpen, resolvePreviewStage } from '../../../../../surveys/domain'
import { readLearnerSurvey, readSurveyPreview } from '../../../../../surveys/postgres'
import { CourseSurvey } from '../../../_components/course-survey'
import { enrolledCourse, learnerSession, parseId } from '../../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../../_components/portal-frame'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {title: 'שאלון'}

const dateFormat = new Intl.DateTimeFormat('he-IL', {timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric'})
const timeFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export default async function SurveyPage({params, searchParams}: {params: Promise<{courseId: string}>; searchParams: Promise<{preview?: string}>}) {
  const id = parseId((await params).courseId)
  const {preview: previewParam} = await searchParams
  const courseHref = `/learn/${id}`
  const session = await learnerSession(`${courseHref}/survey`)
  const course = await enrolledCourse(session, id)
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)

  // Determine preview mode: only for test users (learner, not disabled, testUser === true) who are enrolled.
  const previewStage = resolvePreviewStage(previewParam, session.user)
  const isPreview = previewStage !== null

  let questions: import('../../../../../surveys/domain').Question[] | null = null
  let envelope: import('../../../../../surveys/domain').Envelope | null = null
  let stage: import('../../../../../surveys/domain').Stage | null = null
  let versionHash: string | null = null
  let allowSkip = false

  if (isPreview) {
    // Preview mode: use current configured questions/envelope, ignore surveyEnabled, dates, previous answers.
    const preview = await readSurveyPreview(session.payload.db.pool, course.id)
    if (preview) {
      stage = previewStage
      questions = stage === 'before' ? preview.beforeQuestions : preview.afterQuestions
      envelope = stage === 'before' ? preview.beforeEnvelope : preview.afterEnvelope
      // Generate a version hash for the current questions (used for validation, but submit is skipped in preview).
      const {version} = await import('../../../../../surveys/postgres')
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

  const opensAt = survey?.beforeResolved && !survey.afterSubmitted && course.surveyAfterOpensAt
    ? new Date(course.surveyAfterOpensAt)
    : null
  const scheduled = opensAt && Number.isFinite(opensAt.getTime()) && !afterSurveyOpen(false, opensAt)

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
        <Typography>{scheduled
          ? `הוא ייפתח כאן ב-${dateFormat.format(opensAt)} בשעה ${timeFormat.format(opensAt)}. בינתיים אפשר לחזור לעמוד הקורס.`
          : 'הוא יופיע כאן כשייפתח. בינתיים אפשר לחזור לעמוד הקורס.'}</Typography>
      </Paper>
    </>}
  </PortalFrame>
}
