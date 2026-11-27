import { notFound } from 'next/navigation'
import Button from '@mui/material/Button'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { enrolledCourse, learnerSession, orderedLessons, parseId } from '../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../_components/portal-frame'
import { CourseSpaceCover } from '../../_components/course-space-brand'
import { courseBrandForPreset } from '../../../../staging/course-brand-preset'
import { VideoCourse } from '../../_components/video-course'
import { youtubeVideoId } from '../../../../collections/youtube-url'

export async function renderCourse({ params, searchParams }: { params: Promise<{ courseId: string }>; searchParams: Promise<{ lesson?: string | string[] }> }, contextual = false) {
  const id = parseId((await params).courseId)
  const home = `/${contextual ? 'c' : 'learn'}/${id}`
  const explicit = (await searchParams).lesson
  // The login return policy accepts a lesson path, not a query string.
  const requested = typeof explicit === 'string' && /^[1-9]\d{0,14}$/.test(explicit)
    ? `${home}/${explicit}` : home
  const session = await learnerSession(requested)
  const course = await enrolledCourse(session, id)
  const courseBrand = courseBrandForPreset(course.spaceBrandPreset)
  if (contextual && explicit !== undefined && course.format !== 'video') notFound()
  const lessons = await orderedLessons(session, course.id)
  const videoLessons = lessons.flatMap(({id, title, youtubeUrl}) => {
    const videoId = youtubeVideoId(youtubeUrl)
    return videoId ? [{id, title, videoId}] : []
  })
  const initialLessonId = course.format === 'video' && explicit !== undefined
    ? (typeof explicit === 'string' ? parseId(explicit) : notFound())
    : undefined
  if (initialLessonId !== undefined && !videoLessons.some(({id}) => id === initialLessonId)) notFound()

  if (contextual && explicit === undefined) {
    const first = course.format === 'video' ? videoLessons[0] : lessons[0]
    return <PortalFrame signedIn courseSpace={{ home, title: course.title, section: 'home', brand: courseBrand }}>
      <PageHeading title={course.title} subtitle={course.description} />
      <CourseSpaceCover brand={courseBrand} />
      {first ? <Button href={`${home}/${first.id}`} variant="contained"
        sx={{ minHeight: 44, minWidth: 44 }}>להתחיל ללמוד</Button>
        : <Alert severity="info">אין שיעורים זמינים כרגע.</Alert>}
    </PortalFrame>
  }

  return <PortalFrame signedIn courseSpace={contextual ? {home, title: course.title, section: 'lesson', brand: courseBrand} : undefined} wide={course.format === 'video'}>
    {course.format !== 'video' && !contextual && <BackTo href="/learn">לקורסים שלי</BackTo>}
    {course.format === 'video'
      ? <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 29, sm: 40 }, mb: { xs: 1.5, sm: 2.5 } }}>{course.title}</Typography>
      : <PageHeading eyebrow="קורס" title={course.title} subtitle={course.description} />}
    {course.format === 'video' ? <VideoCourse courseHome={contextual ? home : undefined} key={initialLessonId ?? 'resume'} initialLessonId={initialLessonId} courseId={course.id} learnerId={session.user.id} lessons={videoLessons} /> : <>
      <Typography id="lesson-outline" component="h2" variant="h6" sx={{ mb: 1.25, fontWeight: 700 }}>סדר השיעורים</Typography>
      {lessons.length === 0 ? <Alert severity="info">עדיין לא נוספו שיעורים לקורס.</Alert> : (
        <Paper variant="outlined">
          <List component="ol" disablePadding aria-labelledby="lesson-outline">
            {lessons.map((lesson, i) => <ListItem divider={i < lessons.length - 1} key={lesson.id} sx={{ px: 2, py: 0.5, gap: 1.5 }}>
              <Box aria-hidden sx={{ width: 30, height: 30, borderRadius: '50%', placeItems: 'center', display: 'grid', bgcolor: 'var(--tds-lesson-badge, #e3eeeb)', flex: '0 0 auto' }}>{i + 1}</Box>
              <Link href={`${home}/${lesson.id}`} sx={{ minHeight: 44, display: 'flex', alignItems: 'center', flex: '1 1 auto', py: 1, fontWeight: 700 }}>{lesson.title}</Link>
            </ListItem>)}
          </List>
        </Paper>
      )}
    </>}
  </PortalFrame>
}
