import { notFound, redirect } from 'next/navigation'
import { RichText } from '@payloadcms/richtext-lexical/react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { enrolledCourse, learnerSession, orderedLessons, parseId, visibleDocs } from '../../../_components/learner-data'
import { BackTo, PageHeading, PortalFrame } from '../../../_components/portal-frame'
import { youtubeVideoId } from '../../../../../collections/youtube-url'
import { courseBrandForPreset } from '../../../../../staging/course-brand-preset'
import { protectedPdfHref } from '../../../_components/protected-media'

export async function renderLesson({ params }: { params: Promise<{ courseId: string; lessonId: string }> }, contextual = false) {
  const ids = await params
  const courseId = parseId(ids.courseId)
  const lessonId = parseId(ids.lessonId)
  const home = `/${contextual ? 'c' : 'learn'}/${courseId}`
  const session = await learnerSession(`${home}/${lessonId}`)
  const course = await enrolledCourse(session, courseId)
  const lessons = await orderedLessons(session, course.id)
  const index = lessons.findIndex(({ id }) => id === lessonId)
  if (index === -1) notFound()
  if (course.format === 'video') {
    if (!youtubeVideoId(lessons[index].youtubeUrl)) notFound()
    redirect(`${home}?lesson=${lessonId}`)
  }
  const { payload, user, overrideAccess } = session
  const docs = await visibleDocs(() => payload.find({
    collection: 'lessons', user, overrideAccess, depth: 1, limit: 1,
    where: { and: [{ id: { equals: lessonId } }, { course: { equals: course.id } }] },
  }))
  const lesson = docs[0]
  if (!lesson) notFound()

  const media = lesson.attachment && typeof lesson.attachment === 'object' ? lesson.attachment : null
  const pdfHref = protectedPdfHref(media, course.id, payload.config.serverURL)
  const adjacent = [
    { lesson: lessons[index - 1], label: 'לשיעור הקודם', key: 'previous' },
    { lesson: lessons[index + 1], label: 'לשיעור הבא', key: 'next' },
  ].filter(({ lesson: neighbor }) => !!neighbor)

  return <PortalFrame signedIn courseSpace={contextual ? { home, title: course.title, section: 'lesson', brand: courseBrandForPreset(course.spaceBrandPreset) } : undefined}>
    <BackTo href={home}>{contextual ? 'חזרה לדף הקורס' : 'לשיעורי הקורס'}</BackTo>
    <PageHeading eyebrow={course.title} title={lesson.title} subtitle={`שיעור ${index + 1} מתוך ${lessons.length}`} />
    <Stack spacing={2}>
      <Card component="article" variant="outlined">
        <CardContent sx={{ p: { xs: 2.5, sm: 4 }, '& p:first-of-type': { mt: 0 }, '& p': { lineHeight: 1.8 }, '& pre': { whiteSpace: 'pre-wrap' }, '& img': { maxWidth: '100%' } }}>
          {lesson.body && <RichText data={lesson.body} />}
        </CardContent>
      </Card>
      {pdfHref && media && <Card variant="outlined">
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 1.5, alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
            <div>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>חומר עזר לשיעור</Typography>
              <Typography color="text.secondary"><bdi>{media.filename}</bdi></Typography>
            </div>
            <Button href={pdfHref} variant="outlined" download={media.filename || 'lesson.pdf'} sx={{ minHeight: 44, minWidth: 44 }}>הורדת קובץ PDF</Button>
          </Stack>
        </CardContent>
      </Card>}
      {adjacent.length > 0 && <Box component="nav" aria-label="מעבר בין שיעורים" sx={{ pt: 1 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 1.25 }}>
          {adjacent.map(({ lesson: neighbor, label, key }) => (
            <Card key={key} variant="outlined">
              <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                <Button variant="outlined" fullWidth href={`${home}/${neighbor.id}`}
                  aria-describedby={`lesson-${key}-title`} sx={{ minHeight: 44 }}>{label}</Button>
                <Typography id={`lesson-${key}-title`} color="text.secondary" sx={{ mt: 0.75, textAlign: 'center' }}>
                  {neighbor.title}
                </Typography>
              </CardContent>
            </Card>
          ))}
        </Box>
      </Box>}
    </Stack>
  </PortalFrame>
}
