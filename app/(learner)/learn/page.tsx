import {metadataForContent} from '../../../site/seo'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { Suspense } from 'react'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { AccessNoticeCard, AuthHelpLine, nightSurface } from '../_components/auth-card'
import { LogoutButton } from '../_components/session-actions'
import { CourseAction } from '../_components/course-action'
import { courseArt } from '../_components/course-art'
import { loadEnrolledCourses, visibleDocs } from '../_components/learner-data'
import { learnerPrivatePreviewEnabled } from '../_components/preview-config'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
import { learnerCourseProgress, readCourseProgress, releasedLessonProgressSnapshot } from '../../../progress/postgres'
import { normalizePositionSeconds } from '../../../progress/domain'
import { findContinueTarget, type ContinuePlayback } from '../../../progress/learner'
import { ProgressMeter } from '../_components/progress-meter'
import { youtubeVideoId } from '../../../collections/youtube-url'
import { LearnerButton } from '../_components/learner-link'
import { LearnerLoading } from '../_components/learner-loading'


export const dynamic = 'force-dynamic'

export const metadata: Metadata = metadataForContent({path: '/learn', title: 'הקורסים שלי', robots: {index: false, follow: false}})

export default async function LearnPage({searchParams}: {searchParams: Promise<{notice?: string}>}) {
  const {notice} = await searchParams
  const { session, docs } = await loadEnrolledCourses()
  const { payload, user, overrideAccess } = session
  const videoCourses = docs.filter(course => course.format === 'video').map(course => course.id)
  const videoLessonsByCourse = new Map<number, Array<{id: number; title: string; videoId: string}>>()
  if (videoCourses.length > 0) {
    const lessons = await visibleDocs(() => payload.find({
      collection: 'lessons', user, overrideAccess, depth: 0, pagination: false,
      select: { course: true, title: true, youtubeUrl: true }, where: { course: { in: videoCourses } },
    }))
    for (const lesson of lessons) {
      const courseId = typeof lesson.course === 'object' ? lesson.course.id : lesson.course
      const videoId = youtubeVideoId(lesson.youtubeUrl)
      if (!videoCourses.includes(courseId) || !videoId) continue
      const playable = videoLessonsByCourse.get(courseId) ?? []
      playable.push({id: lesson.id, title: lesson.title, videoId})
      videoLessonsByCourse.set(courseId, playable)
    }
  }
  const progress = await learnerCourseProgress(payload.db.pool, user.id, docs.map(course => course.id))
  const playback = videoCourses.length
    ? await releasedLessonProgressSnapshot(payload.db.pool, user.id, videoCourses)
    : {lessons: [] as Awaited<ReturnType<typeof releasedLessonProgressSnapshot>>['lessons']}
  // Same playback shape the course page feeds to findContinueTarget, grouped per course.
  const playbackByCourse = new Map<number, ContinuePlayback[]>()
  for (const row of playback.lessons) {
    const positionSeconds = normalizePositionSeconds(row.last_position_seconds)
    if (positionSeconds === null) continue
    const group = playbackByCourse.get(row.course_id) ?? []
    group.push({
      lessonId: row.lesson_id, positionSeconds,
      lastPositionCapturedAt: row.last_position_captured_at?.toISOString() ?? null,
      lastViewedAt: row.last_viewed_at?.toISOString() ?? null,
    })
    playbackByCourse.set(row.course_id, group)
  }
  const single = docs.length === 1
  const privatePreview = learnerPrivatePreviewEnabled((await headers()).get('host'))
  const denied = notice === 'no_access'
  return <PortalFrame signedIn>
    <Box sx={{ mb: { xs: 2, sm: 3.5 }, maxWidth: 580 }}>
      <PageHeading title="הקורסים שלי" />
      <LearnerButton href="/courses" variant="outlined" sx={{minHeight: 44}}>לכל הקורסים במרחב</LearnerButton>
      {privatePreview && <LearnerButton href="/learn/preview" variant="outlined" sx={{minHeight: 44}}>כניסה לדוגמת דממה חיה</LearnerButton>}
    </Box>
    {denied && <AccessNoticeCard><LogoutButton reauthenticate /></AccessNoticeCard>}
    {!docs.length && !denied && (
      <LibraryState title="עדיין אין לך קורסים פתוחים">
        אם נרשמת עם חשבון אחר, אפשר לצאת ולהתחבר אליו.
      </LibraryState>
    )}
    {docs.length > 0 && (
      <Suspense fallback={<LearnerLoading variant="courses" />}>
        <Box component="ul" aria-label="קורסים זמינים" sx={{
          m: 0, p: 0, listStyle: 'none', display: 'grid', gap: { xs: 1.5, sm: 2 }, maxWidth: single ? 680 : undefined,
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: single ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))' },
        }}>
          {docs.map(course => {
            const summary = readCourseProgress(progress, course.id)
            const video = course.format === 'video'
            const playableLessons = videoLessonsByCourse.get(course.id) ?? []
            const playableIds = playableLessons.map(lesson => lesson.id)
            // The library card must offer the same continue target as the course page.
            const continueTarget = video
              ? findContinueTarget(playableLessons, summary.completedLessonIds, playbackByCourse.get(course.id) ?? [])
              : null
            // A viewed course with no saved minute still resumes the last opened
            // lesson (video included), so the CTA reads "המשך לקורס" and not
            // "כניסה לקורס". The saved minute and the thumbnail hint stay tied
            // to continueTarget alone.
            const resumeLessonId = summary.complete
              ? null : continueTarget?.lesson.id ?? summary.resumeLessonId
            const resumePositionSeconds = summary.complete ? 0 : continueTarget?.positionSeconds ?? 0
            const resumeLesson = summary.complete ? null : continueTarget?.lesson ?? null
            return <Card component="li" variant="outlined" key={course.id} sx={{
              minWidth: 0, borderRadius: 'var(--r-lg)', display: 'flex', flexDirection: 'column',
            }}>
              <Box aria-hidden sx={{
                ...courseArt, height: { xs: 76, sm: single ? 124 : 88 }, opacity: 0.93,
              }} />
              <CardContent sx={{
                px: { xs: 2.25, sm: single ? 4 : 2.75 }, py: { xs: 2, sm: single ? 3 : 2.5 },
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch',
                '&:last-child': { pb: { xs: 2.25, sm: single ? 3 : 2.75 } },
              }}>
                <Typography component="p" color="text.secondary" sx={{
                  fontWeight: 700, fontSize: '0.8125rem', mb: 0.75,
                }}>{video ? 'קורס וידאו' : 'קורס טקסט ומסמכים'}</Typography>
                <Typography component="h2" variant="h2" sx={{
                  fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.23,
                  fontSize: single ? { xs: '1.5rem', sm: '2rem' } : 'var(--fs-h3)',
                }}>{course.title}</Typography>
                {course.description && <Typography color="text.secondary" sx={{
                  mt: 1, whiteSpace: 'pre-wrap', lineHeight: 1.55, maxWidth: '60ch',
                }}>{course.description}</Typography>}
                <Box sx={{ mt: 'auto', pt: 2, inlineSize: { xs: '100%', sm: single ? 260 : '100%' }, maxWidth: '100%' }}>
                  <ProgressMeter summary={summary} />
                  <CourseAction resumeLessonId={resumeLessonId} resumePositionSeconds={resumePositionSeconds}
                    resumeLesson={resumeLesson} video={video}
                    courseId={course.id} learnerId={user.id} title={course.title} availableLessonIds={summary.complete ? [] : playableIds} />
                </Box>
              </CardContent>
            </Card>
          })}
        </Box>
      </Suspense>
    )}
  </PortalFrame>
}

function LibraryState({title, children}: {title: string; children: string | string[]}) {
  return <Card component="section" aria-labelledby="library-state" variant="outlined" sx={{
    ...nightSurface, maxWidth: 600, mb: 2,
  }}>
    <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
      <Stack spacing={1.5}>
        <Box component="img" src="/courses/masa-banishima/mark.svg" alt="" width={48} height={48} sx={{ display: 'block' }} />
        <Typography id="library-state" component="h2" variant="h2" sx={{
          fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--on-night)',
        }}>{title}</Typography>
        <Typography sx={{ color: 'var(--on-night-muted)' }}>{children}</Typography>
        <AuthHelpLine />
        <Box><LogoutButton reauthenticate /></Box>
      </Stack>
    </CardContent>
  </Card>
}
