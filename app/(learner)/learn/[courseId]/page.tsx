import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { enrolledCourse, learnerSession, orderedLessons, parseId } from '../../_components/learner-data'
import { PageHeading, PortalFrame } from '../../_components/portal-frame'
import { VideoCourse } from '../../_components/video-course'
import { youtubeVideoId } from '../../../../collections/youtube-url'

export default async function CoursePage({ params }: { params: Promise<{ courseId: string }> }) {
  const id = parseId((await params).courseId)
  const session = await learnerSession(`/learn/${id}`)
  const course = await enrolledCourse(session, id)
  const lessons = await orderedLessons(session, course.id)
  const videoLessons = lessons.flatMap(({id, title, youtubeUrl}) => {
    const videoId = youtubeVideoId(youtubeUrl)
    return videoId ? [{id, title, videoId}] : []
  })
  return <PortalFrame signedIn wide={course.format === 'video'}>
    <Box component="nav" aria-label="ניווט באזור הלימוד" sx={{ mb: course.format === 'video' ? 1 : 2 }}><Link href="/learn" sx={{ minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>כל הקורסים שלי</Link></Box>
    {course.format === 'video'
      ? <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 29, sm: 40 }, mb: { xs: 1.5, sm: 2.5 } }}>{course.title}</Typography>
      : <PageHeading eyebrow="קורס" title={course.title} subtitle={course.description} />}
    {course.format === 'video' ? <VideoCourse courseId={course.id} learnerId={session.user.id} lessons={videoLessons} /> : <>
      <Typography id="lesson-outline" component="h2" variant="h6" sx={{ mb: 1.25, fontWeight: 700 }}>סדר השיעורים</Typography>
      {lessons.length === 0 ? <Alert severity="info">עדיין לא נוספו שיעורים לקורס.</Alert> : (
        <Paper variant="outlined">
          <List component="ol" disablePadding aria-labelledby="lesson-outline">
            {lessons.map((lesson, i) => <ListItem divider={i < lessons.length - 1} key={lesson.id} sx={{ px: 2, py: 0.5, gap: 1.5 }}>
              <Box aria-hidden sx={{ width: 30, height: 30, borderRadius: '50%', placeItems: 'center', display: 'grid', bgcolor: '#e3eeeb', flex: '0 0 auto' }}>{i + 1}</Box>
              <Link href={`/learn/${course.id}/${lesson.id}`} sx={{ minHeight: 44, display: 'flex', alignItems: 'center', flex: '1 1 auto', py: 1, fontWeight: 700 }}>{lesson.title}</Link>
            </ListItem>)}
          </List>
        </Paper>
      )}
    </>}
  </PortalFrame>
}
