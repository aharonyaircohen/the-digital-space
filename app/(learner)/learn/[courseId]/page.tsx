import { readLearnerSurvey, readLearnerSurveyComparison } from '../../../../surveys/postgres'
import { CourseSurvey } from '../../_components/course-survey'
import { SurveyComparisonSection } from '../../_components/survey-comparison'
import { SURVEY_COMPARISON_COPY } from '../../_components/survey-comparison-copy'
import { notFound } from 'next/navigation'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { enrolledCourse, learnerSession, orderedLessons, parseId } from '../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../_components/portal-frame'
import { learnerCourseProgress, readCourseProgress } from '../../../../progress/postgres'
import { ProgressMeter } from '../../_components/progress-meter'
import { VideoCourse } from '../../_components/video-course'
import { youtubeVideoId } from '../../../../collections/youtube-url'

export default async function CoursePage({ params, searchParams }: { params: Promise<{ courseId: string }>; searchParams: Promise<{ lesson?: string | string[] }> }) {
  const id = parseId((await params).courseId)
  const explicit = (await searchParams).lesson
  // The login return policy accepts a lesson path, not a query string.
  const requested = typeof explicit === 'string' && /^[1-9]\d{0,14}$/.test(explicit)
    ? `/learn/${id}/${explicit}` : `/learn/${id}`
  const session = await learnerSession(requested)
  const course = await enrolledCourse(session, id)
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)
  if (survey?.showBefore) return <PortalFrame signedIn>
    <BackTo href="/learn">לקורסים שלי</BackTo>
    <PageHeading eyebrow="קורס" title={course.title} />
    <CourseSurvey courseId={course.id} stage="before" questions={survey.beforeQuestions} version={survey.versions.before} allowSkip={survey.allowSkip} envelope={survey.envelopes.before} />
  </PortalFrame>
  const comparison = survey?.afterSubmitted
    ? await readLearnerSurveyComparison(session.payload.db.pool, session.user, course.id)
    : null
  const [lessons, progressRows] = await Promise.all([
    orderedLessons(session, course.id), learnerCourseProgress(session.payload.db.pool, session.user.id, [course.id]),
  ])
  const progress = readCourseProgress(progressRows, course.id)
  const videoLessons = lessons.flatMap(({id, title, youtubeUrl}) => {
    const videoId = youtubeVideoId(youtubeUrl)
    return videoId ? [{id, title, videoId}] : []
  })
  const initialLessonId = course.format === 'video' && explicit !== undefined
    ? (typeof explicit === 'string' ? parseId(explicit) : notFound())
    : undefined
  if (initialLessonId !== undefined && !videoLessons.some(({id}) => id === initialLessonId)) notFound()

  const resumeVideoId = videoLessons.some(lesson => lesson.id === progress.resumeLessonId) ? progress.resumeLessonId ?? undefined : undefined
  return <PortalFrame signedIn wide={course.format === 'video'}>
    {course.format !== 'video' && <BackTo href="/learn">לקורסים שלי</BackTo>}
    {course.format === 'video'
      ? <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 29, sm: 40 }, mb: { xs: 1.5, sm: 2.5 } }}>{course.title}</Typography>
      : <PageHeading eyebrow="קורס" title={course.title} subtitle={course.description} />}
    {comparison && <Box sx={{mb: 2}}><Link href="#survey-comparison" sx={{minHeight: 44, display: 'inline-flex', alignItems: 'center'}}>{SURVEY_COMPARISON_COPY.coursePageLink}</Link></Box>}
    {survey?.showAfter && <CourseSurvey courseId={course.id} stage="after" questions={survey.afterQuestions} version={survey.versions.after} envelope={survey.envelopes.after} />}
    {comparison && <SurveyComparisonSection comparison={comparison} />}
    {course.format === 'video' ? <VideoCourse key={initialLessonId ?? 'resume'} initialLessonId={initialLessonId ?? resumeVideoId} progress={progress} courseId={course.id} learnerId={session.user.id} lessons={videoLessons} /> : <>
      <ProgressMeter summary={progress} />
      <Typography id="lesson-outline" component="h2" variant="h6" sx={{ mb: 1.25, fontWeight: 700 }}>סדר השיעורים</Typography>
      {lessons.length === 0 ? <Alert severity="info">עדיין לא נוספו שיעורים לקורס.</Alert> : (
        <Paper variant="outlined">
          <List component="ol" disablePadding aria-labelledby="lesson-outline">
            {lessons.map((lesson, i) => <ListItem divider={i < lessons.length - 1} key={lesson.id} sx={{ px: 2, py: 0.5, gap: 1.5 }}>
              <Box aria-hidden sx={{ width: 30, height: 30, borderRadius: '50%', placeItems: 'center', display: 'grid', bgcolor: 'var(--tds-lesson-badge, #e3eeeb)', flex: '0 0 auto' }}>{i + 1}</Box>
              <Link href={`/learn/${course.id}/${lesson.id}`} sx={{ minHeight: 44, display: 'flex', alignItems: 'center', flex: '1 1 auto', py: 1, fontWeight: 700 }}>{lesson.title}</Link>
            </ListItem>)}
          </List>
        </Paper>
      )}
    </>}
  </PortalFrame>
}
