import type { Metadata } from 'next'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Typography from '@mui/material/Typography'
import { CourseAction } from '../_components/course-action'
import { courseArt } from '../_components/course-art'
import { learnerSession, visibleDocs } from '../_components/learner-data'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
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
  return <PortalFrame signedIn>
    <PageHeading eyebrow="אזור לימוד" title="הקורסים שלי" subtitle="כאן נמצאים הקורסים שקיבלת אליהם גישה." />
    {notice === 'no_access' && <Alert severity="info" sx={{ mb: 2 }}>
      אין גישה לקורס בחשבון Google שנבחר. כדי לבחור חשבון אחר, יש לצאת ולהתחבר שוב.
    </Alert>}
    {docs.length === 0 ? <Alert severity="info">עדיין אין קורסים פתוחים עבורך. אפשר לפנות לצוות לבדיקת ההרשמה.</Alert> : (
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {docs.map(course => <Card component="li" variant="outlined" key={course.id} sx={{ p: 1, display: 'flex', flexDirection: 'column' }}>
          {course.format === 'video' && <Box aria-hidden sx={{ ...courseArt, borderRadius: 2, height: { xs: 114, sm: 140 } }} />}
          <CardContent sx={{ px: 1.5, py: 1.75, flex: 1, display: 'flex', flexDirection: 'column', '&:last-child': { pb: 1.5 } }}>
            <Typography component="h2" variant="h6" sx={{ fontWeight: 800 }}>{course.title}</Typography>
            {course.description && <Typography color="text.secondary" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}>{course.description}</Typography>}
            <Box sx={{ mt: 'auto', pt: 1.75 }}>
              <CourseAction courseId={course.id} learnerId={user.id} title={course.title} availableLessonIds={videoLessonIds.get(course.id) ?? []} />
            </Box>
          </CardContent>
        </Card>)}
      </Box>
    )}
  </PortalFrame>
}
