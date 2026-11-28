import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LogoutButton } from '../_components/session-actions'
import { CourseAction } from '../_components/course-action'
import { courseArt } from '../_components/course-art'
import { learnerSession, visibleDocs } from '../_components/learner-data'
import { learnerPrivatePreviewEnabled } from '../_components/preview-config'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
import { learnerCourseProgress, readCourseProgress } from '../../../progress/postgres'
import { ProgressMeter } from '../_components/progress-meter'
import { youtubeVideoId } from '../../../collections/youtube-url'

export const metadata: Metadata = { title: 'הקורסים שלי' }

export default async function LearnPage({searchParams}: {searchParams: Promise<{notice?: string}>}) {
  const {notice} = await searchParams
  const { payload, user, overrideAccess } = await learnerSession()
  const docs = await visibleDocs(() => payload.find({ collection: 'courses', user, overrideAccess, depth: 0, sort: 'title', pagination: false }))
  const videoCourses = docs.filter(course => course.format === 'video').map(course => course.id)
  const videoLessonIds = new Map<number, number[]>()
  if (videoCourses.length > 0) {
    const lessons = await visibleDocs(() => payload.find({
      collection: 'lessons', user, overrideAccess, depth: 0, pagination: false,
      select: { course: true, youtubeUrl: true }, where: { course: { in: videoCourses } },
    }))
    for (const lesson of lessons) {
      const courseId = typeof lesson.course === 'object' ? lesson.course.id : lesson.course
      if (!videoCourses.includes(courseId) || !youtubeVideoId(lesson.youtubeUrl)) continue
      const ids = videoLessonIds.get(courseId) ?? []
      ids.push(lesson.id)
      videoLessonIds.set(courseId, ids)
    }
  }
  const progress = await learnerCourseProgress(payload.db.pool, user.id, docs.map(course => course.id))
  const single = docs.length === 1
  const privatePreview = learnerPrivatePreviewEnabled((await headers()).get('host'))
  const denied = notice === 'no_access'
  return <PortalFrame signedIn>
    <Box sx={{ mb: { xs: 2, sm: 3.5 }, maxWidth: 580 }}>
      <PageHeading title="הקורסים שלי" />
      {privatePreview && <Button href="/learn/preview" variant="outlined" sx={{minHeight: 44}}>כניסה לדוגמת דממה חיה</Button>}
    </Box>
    {denied && (
      <LibraryState title="אין גישה לקורס בחשבון הזה" kind="access">
        כדי לבחור חשבון Google אחר, יש לצאת ולהתחבר שוב.
      </LibraryState>
    )}
    {!docs.length && !denied && (
      <LibraryState title="עדיין אין לך קורסים פתוחים" kind="empty">
        אם נרשמת עם חשבון אחר, אפשר לצאת ולהתחבר אליו.
      </LibraryState>
    )}
    {docs.length > 0 && (
      <Box component="ul" aria-label="קורסים זמינים" sx={{
        m: 0, p: 0, listStyle: 'none', display: 'grid', gap: { xs: 1.5, sm: 2 }, maxWidth: single ? 680 : undefined,
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: single ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))' },
      }}>
        {docs.map(course => {
          const summary = readCourseProgress(progress, course.id)
          const video = course.format === 'video'
          const playableIds = videoLessonIds.get(course.id) ?? []
          return <Card component="li" variant="outlined" key={course.id} sx={{
            minWidth: 0, borderRadius: 2, display: 'flex', flexDirection: 'column',
          }}>
            {single && <Box aria-hidden sx={{
              ...courseArt, height: { xs: 76, sm: 124 }, opacity: 0.93,
            }} />}
            <CardContent sx={{
              px: { xs: 2.25, sm: single ? 4 : 2.75 }, py: { xs: 2, sm: single ? 3 : 2.5 },
              flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch',
              '&:last-child': { pb: { xs: 2.25, sm: single ? 3 : 2.75 } },
            }}>
              <Typography component="p" color="text.secondary" sx={{
                fontWeight: 700, fontSize: '0.8125rem', mb: 0.75,
              }}>{video ? 'קורס וידאו' : 'קורס טקסט ומסמכים'}</Typography>
              <Typography component="h2" variant="h6" sx={{
                fontWeight: 800, lineHeight: 1.23, fontSize: single ? { xs: '1.5rem', sm: '2rem' } : '1.25rem',
              }}>{course.title}</Typography>
              {course.description && <Typography color="text.secondary" sx={{
                mt: 1, whiteSpace: 'pre-wrap', lineHeight: 1.55, maxWidth: '60ch',
              }}>{course.description}</Typography>}
              <Box sx={{ mt: 'auto', pt: 2, inlineSize: { xs: '100%', sm: single ? 260 : '100%' }, maxWidth: '100%' }}>
                <ProgressMeter summary={summary} />
                <CourseAction resumeLessonId={summary.resumeLessonId} courseId={course.id} learnerId={user.id} title={course.title} availableLessonIds={summary.complete ? [] : playableIds} />
              </Box>
            </CardContent>
          </Card>
        })}
      </Box>
    )}
  </PortalFrame>
}

function LibraryState({title, kind, children}: {title: string; kind: 'access' | 'empty'; children: string | string[]}) {
  return <Card component="section" aria-labelledby="library-state" variant="outlined" sx={{
    maxWidth: 600, mb: 2, bgcolor: kind === 'access' ? 'var(--tds-access-surface, #f1f6f3)' : 'background.paper', borderRadius: 2,
  }}>
    <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
      <Stack spacing={0.75}>
        <Typography id="library-state" component="h2" variant="h6" sx={{ fontWeight: 800 }}>{title}</Typography>
        <Typography color="text.secondary">{children}</Typography>
      <Box sx={{ mt: 1 }}><LogoutButton reauthenticate /></Box>
      </Stack>
    </CardContent>
  </Card>
}
