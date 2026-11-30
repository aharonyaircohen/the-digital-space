import { readLearnerSurvey } from '../../../../surveys/postgres'
import { CourseSurvey } from '../../_components/course-survey'
import { notFound } from 'next/navigation'
import Typography from '@mui/material/Typography'
import { enrolledCourse, learnerSession, orderedLessons, parseId } from '../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../_components/portal-frame'
import {
  learnerCourseProgress, lessonPlaybackSeconds, readCourseProgress, releasedLessonProgressSnapshot,
} from '../../../../progress/postgres'
import { ProgressMeter } from '../../_components/progress-meter'
import { LessonOutline } from '../../_components/lesson-outline'
import { VideoCourse } from '../../_components/video-course'
import { youtubeVideoId } from '../../../../collections/youtube-url'


export const dynamic = 'force-dynamic'

export default async function CoursePage({ params, searchParams }: { params: Promise<{ courseId: string }>; searchParams: Promise<{ lesson?: string | string[] }> }) {
  const id = parseId((await params).courseId)
  const explicit = (await searchParams).lesson
  // The login return policy accepts a lesson path, not a query string.
  const requested = typeof explicit === 'string' && /^[1-9]\d{0,14}$/.test(explicit)
    ? `/learn/${id}/${explicit}` : `/learn/${id}`
  const session = await learnerSession(requested)
  const course = await enrolledCourse(session, id)
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)
  if (survey?.showBefore) return <PortalFrame signedIn courseLabel={course.title}>
    <BackTo href="/learn">לקורסים שלי</BackTo>
    <PageHeading eyebrow="קורס" title={course.title} />
    <CourseSurvey courseId={course.id} stage="before" questions={survey.beforeQuestions} version={survey.versions.before} allowSkip={survey.allowSkip} envelope={survey.envelopes.before} />
  </PortalFrame>
  const [lessons, progressRows, playbackRows] = await Promise.all([
    orderedLessons(session, course.id), learnerCourseProgress(session.payload.db.pool, session.user.id, [course.id]),
    course.format === 'video'
      ? releasedLessonProgressSnapshot(session.payload.db.pool, session.user.id, [course.id])
      : Promise.resolve({lessons: [] as {lesson_id: number; last_position_seconds: number | null}[]}),
  ])
  const progress = readCourseProgress(progressRows, course.id)
  const playbackSeconds: Record<number, number> = {}
  for (const [lessonId, seconds] of lessonPlaybackSeconds(playbackRows.lessons)) playbackSeconds[lessonId] = seconds
  const videoLessons = lessons.flatMap(({id, title, youtubeUrl}) => {
    const videoId = youtubeVideoId(youtubeUrl)
    return videoId ? [{id, title, videoId}] : []
  })
  const initialLessonId = course.format === 'video' && explicit !== undefined
    ? (typeof explicit === 'string' ? parseId(explicit) : notFound())
    : undefined
  if (initialLessonId !== undefined && !videoLessons.some(({id}) => id === initialLessonId)) notFound()

  const resumeVideoId = videoLessons.some(lesson => lesson.id === progress.resumeLessonId) ? progress.resumeLessonId ?? undefined : undefined
  return <PortalFrame signedIn wide={course.format === 'video'} courseLabel={course.title}>
    {course.format !== 'video' && <BackTo href="/learn">לקורסים שלי</BackTo>}
    {course.format === 'video'
      ? <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 29, sm: 40 }, mb: { xs: 1.5, sm: 2.5 } }}>{course.title}</Typography>
      : <PageHeading eyebrow="קורס" title={course.title} subtitle={course.description} />}
    {survey?.showAfter && <CourseSurvey courseId={course.id} stage="after" questions={survey.afterQuestions} version={survey.versions.after} envelope={survey.envelopes.after} />}
    {course.format === 'video' ? <VideoCourse key={initialLessonId ?? 'resume'} initialLessonId={initialLessonId ?? resumeVideoId} progress={progress} playbackSeconds={playbackSeconds} courseId={course.id} learnerId={session.user.id} lessons={videoLessons} /> : <>
      <ProgressMeter summary={progress} />
      <LessonOutline courseId={course.id} lessons={lessons} completedLessonIds={progress.completedLessonIds} />
    </>}
  </PortalFrame>
}
