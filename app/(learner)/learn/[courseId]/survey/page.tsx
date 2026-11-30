import type { Metadata } from 'next'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { afterSurveyOpen } from '../../../../../surveys/domain'
import { readLearnerSurvey } from '../../../../../surveys/postgres'
import { CourseSurvey } from '../../../_components/course-survey'
import { enrolledCourse, learnerSession, parseId } from '../../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../../_components/portal-frame'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {title: 'שאלון'}

const dateFormat = new Intl.DateTimeFormat('he-IL', {timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric'})
const timeFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export default async function SurveyPage({params}: {params: Promise<{courseId: string}>}) {
  const id = parseId((await params).courseId)
  const courseHref = `/learn/${id}`
  const session = await learnerSession(`${courseHref}/survey`)
  const course = await enrolledCourse(session, id)
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)
  // The opening survey takes precedence, just as it does on the course page.
  const stage = survey?.showBefore ? 'before' : survey?.showAfter ? 'after' : null
  const opensAt = survey?.beforeResolved && !survey.afterSubmitted && course.surveyAfterOpensAt
    ? new Date(course.surveyAfterOpensAt)
    : null
  const scheduled = opensAt && Number.isFinite(opensAt.getTime()) && !afterSurveyOpen(false, opensAt)

  return <PortalFrame signedIn courseLabel={course.title}>
    <BackTo href={courseHref}>חזרה לעמוד הקורס</BackTo>
    {survey && stage ? <>
      <PageHeading eyebrow="קורס" title={course.title} />
      <CourseSurvey key={stage} courseId={course.id} stage={stage}
        questions={stage === 'before' ? survey.beforeQuestions : survey.afterQuestions}
        version={survey.versions[stage]} allowSkip={stage === 'before' && survey.allowSkip}
        envelope={survey.envelopes[stage]} />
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
