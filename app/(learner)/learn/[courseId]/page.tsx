import {chronicResourceLabels} from '../../../../courses/chronic-dehydration-presentation'
import {chronicReferralAvailable} from '../../../../courses/chronic-dehydration-referral'
import {metadataForContent} from '../../../../site/seo'
import {readPlacements} from '../../../../surveys/runtime'
import {PlacementSurveys} from '../../_components/placement-surveys'
import { readLearnerSurvey, readLearnerSurveyComparison } from '../../../../surveys/postgres'
import { CourseSurvey } from '../../_components/course-survey'
import { SurveyComparisonSection } from '../../_components/survey-comparison'
import { SURVEY_COMPARISON_COPY } from '../../_components/survey-comparison-copy'
import { notFound, redirect } from 'next/navigation'
import { Suspense } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Link from '@mui/material/Link'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { enrolledCourse, learnerSession, orderedLessons, parseId } from '../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../_components/portal-frame'
import {
  learnerCourseProgress, lessonPlaybackSeconds, readCourseProgress, releasedLessonProgressSnapshot,
} from '../../../../progress/postgres'
import { normalizePositionSeconds, type ProgressStatus } from '../../../../progress/domain'
import { findContinueTarget, type ContinuePlayback } from '../../../../progress/learner'
import { ProgressMeter } from '../../_components/progress-meter'
import { LessonOutline } from '../../_components/lesson-outline'
import { lessonOutline } from '../../_components/lesson-presentation'
import { VideoCourse } from '../../_components/video-course'
import { youtubeVideoId } from '../../../../collections/youtube-url'
import { LearnerLoading } from '../../_components/learner-loading'


export const dynamic = 'force-dynamic'

// Only for team test users: quick links to the survey previews (never saved, never counted).
function TestUserTools({courseId}: {courseId: number}) {
  return <Paper variant="outlined" sx={{mb: 2, p: {xs: 2, sm: 3}}}>
    <Typography component="strong" variant="body1" sx={{fontWeight: 700, mb: 1, display: 'block'}}>כלי בדיקה</Typography>
    <Stack direction={{xs: 'column', sm: 'row'}} spacing={1} sx={{minHeight: 44}}>
      <Button component="a" variant="outlined" href={`/learn/${courseId}/survey?preview=before`} sx={{minHeight: 44, flex: '1 1 auto'}}>תצוגה מקדימה: שאלון פתיחה</Button>
      <Button component="a" variant="outlined" href={`/learn/${courseId}/survey?preview=after`} sx={{minHeight: 44, flex: '1 1 auto'}}>תצוגה מקדימה: שאלון סיום</Button>
    </Stack>
  </Paper>
}

async function CourseContent({
  session,
  course,
  lessons,
  videoLessons,
  initialLessonId,
  isTestUser,
}: {
  session: Awaited<ReturnType<typeof learnerSession>>
  course: Awaited<ReturnType<typeof enrolledCourse>>
  lessons: Awaited<ReturnType<typeof orderedLessons>>
  videoLessons: Array<{
    id: number; title: string; videoId: string
    body?: Awaited<ReturnType<typeof orderedLessons>>[number]['body']
    durationSeconds?: number | null; publishAt?: string | null; createdAt?: string | null
  }>
  initialLessonId: number | undefined
  isTestUser: boolean
}) {
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)
  if (survey?.showBefore) return <PortalFrame signedIn courseLabel={course.title}>
    <BackTo href="/learn">לקורסים שלי</BackTo>
    <PageHeading eyebrow="קורס" title={course.title} />
    {isTestUser && <TestUserTools courseId={course.id} />}
    <CourseSurvey courseId={course.id} stage="before" questions={survey.beforeQuestions} version={survey.versions.before} allowSkip={survey.allowSkip} envelope={survey.envelopes.before} />
  </PortalFrame>
  const comparison = survey?.afterSubmitted
    ? await readLearnerSurveyComparison(session.payload.db.pool, session.user, course.id)
    : null
  const [progressRows, playbackRows] = await Promise.all([
    learnerCourseProgress(session.payload.db.pool, session.user.id, [course.id]),
    course.format === 'video'
      ? releasedLessonProgressSnapshot(session.payload.db.pool, session.user.id, [course.id])
      : Promise.resolve({lessons: [] as Awaited<ReturnType<typeof releasedLessonProgressSnapshot>>['lessons']}),
  ])
  const progress = readCourseProgress(progressRows, course.id)
  const playbackSeconds: Record<number, number> = {}
  for (const [lessonId, seconds] of lessonPlaybackSeconds(playbackRows.lessons)) playbackSeconds[lessonId] = seconds
  const playback: ContinuePlayback[] = []
  const statuses: Record<number, ProgressStatus> = {}
  for (const row of playbackRows.lessons) {
    const positionSeconds = normalizePositionSeconds(row.last_position_seconds)
    if (positionSeconds !== null) {
      playback.push({
        lessonId: row.lesson_id, positionSeconds,
        lastPositionCapturedAt: row.last_position_captured_at?.toISOString() ?? null,
        lastViewedAt: row.last_viewed_at?.toISOString() ?? null,
      })
    }
    if (row.status) statuses[row.lesson_id] = row.status
  }
  const continueTarget = findContinueTarget(videoLessons, progress.completedLessonIds, playback)
  const resumeVideoId = continueTarget?.lesson.id
    ?? (videoLessons.some(lesson => lesson.id === progress.resumeLessonId) ? progress.resumeLessonId ?? undefined : undefined)
  const placements = await readPlacements(session.payload.db.pool, session.user.id, course.id)
  return <PortalFrame signedIn variant={course.format === 'video' ? 'lesson-workspace' : undefined} wide={course.format === 'video'} courseLabel={course.title}>
    {course.format !== 'video' && <BackTo href="/learn">לקורסים שלי</BackTo>}
    {course.format === 'video'
      ? <Typography component="h1" id={`course-heading-${course.id}`} tabIndex={-1} variant="h1" sx={{ fontSize: { xs: 29, sm: 40 }, mb: { xs: 1.5, sm: 2.5 } }}>{course.title}</Typography>
      : <PageHeading eyebrow="קורס" title={course.title} subtitle={course.description} />}
    <Box data-course-extras sx={{display: 'contents'}}>
      {isTestUser && <TestUserTools courseId={course.id} />}
      {comparison && <Box sx={{mb: 2}}><Link href="#survey-comparison" sx={{minHeight: 44, display: 'inline-flex', alignItems: 'center'}}>{SURVEY_COMPARISON_COPY.coursePageLink}</Link></Box>}
      <PlacementSurveys surveys={placements} />
      {survey?.showAfter && <CourseSurvey courseId={course.id} stage="after" questions={survey.afterQuestions} version={survey.versions.after} envelope={survey.envelopes.after} />}
      {comparison && <SurveyComparisonSection comparison={comparison} />}
    </Box>
    {course.format === 'video' ? (
      <>
        <Suspense fallback={<Box sx={{ minHeight: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Typography variant="body2" color="text.secondary">טוען…</Typography></Box>}>
          <VideoCourse key={course.id} initialLessonId={initialLessonId ?? resumeVideoId} progress={progress}
            playbackSeconds={playbackSeconds} playback={playback} statuses={statuses}
            courseId={course.id} learnerId={session.user.id} lessons={videoLessons}
            preserveBodyHeadings={!!chronicResourceLabels(course.slug || '')}
            resourceLabels={chronicResourceLabels(course.slug || '')}
            referralLessonId={await chronicReferralAvailable(session.payload.db.pool, course.slug || '') ? lessons.at(-1)?.id : undefined}
            outline={lessonOutline(lessons, true)} />
        </Suspense>

      </>
    ) : (
      <>
        <ProgressMeter summary={progress} />
        <LessonOutline courseId={course.id} lessons={lessons} completedLessonIds={progress.completedLessonIds} />
      </>
    )}
  </PortalFrame>
}

export default async function CoursePage({ params, searchParams }: { params: Promise<{ courseId: string }>; searchParams: Promise<{ lesson?: string | string[] }> }) {
  const id = parseId((await params).courseId)
  const explicit = (await searchParams).lesson
  // The login return policy accepts a lesson path, not a query string.
  const requested = typeof explicit === 'string' && /^[1-9]\d{0,14}$/.test(explicit)
    ? `/learn/${id}/${explicit}` : `/learn/${id}`
  const session = await learnerSession(requested)
  const course = await enrolledCourse(session, id)
  const isTestUser = session.user.testUser === true

  // Load lessons for every enrolled course before Suspense boundary.
  const lessons = await orderedLessons(session, course.id)
  const videoLessons = lessons.flatMap(({id, title, youtubeUrl, body, durationSeconds, publishAt, createdAt}) => {
    const videoId = youtubeVideoId(youtubeUrl)
    return videoId ? [{id, title, videoId, body, durationSeconds, publishAt, createdAt}] : []
  })

  // Validate ?lesson= query for video courses before Suspense boundary to avoid soft 404.
  const writtenIds = lessons
    .filter(lesson => !youtubeVideoId(lesson.youtubeUrl) && lesson.body?.root?.children?.length)
    .map(lesson => lesson.id)
  let initialLessonId: number | undefined = undefined
  if (course.format === 'video' && explicit !== undefined) {
    if (typeof explicit !== 'string') notFound()
    initialLessonId = parseId(explicit)
    // A written-only closing unit is opened on its own lesson page.
    if (writtenIds.includes(initialLessonId)) redirect(`/learn/${course.id}/${initialLessonId}`)
    if (!videoLessons.some(({id}) => id === initialLessonId)) notFound()
  }

  return (
    <Suspense fallback={<LearnerLoading variant="course" />}>
      <CourseContent
        session={session}
        course={course}
        lessons={lessons}
        videoLessons={videoLessons}
        initialLessonId={initialLessonId}
        isTestUser={isTestUser}
      />
    </Suspense>
  )
}
export const metadata = metadataForContent({path: '/learn', title: 'המרחב הדיגיטלי', robots: {index: false, follow: false}})
