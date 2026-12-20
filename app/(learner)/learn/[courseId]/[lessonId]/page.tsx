import {readPlacements} from '../../../../../surveys/runtime'
import {PlacementSurveys} from '../../../_components/placement-surveys'
import { readLearnerSurvey } from '../../../../../surveys/postgres'
import { notFound, redirect } from 'next/navigation'
import {readingTextStyles} from '../../../_components/reading-text'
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
import { LessonProgress } from '../../../_components/lesson-progress'
import { learnerCourseProgress, readCourseProgress } from '../../../../../progress/postgres'
import { protectedPdfHref } from '../../../_components/protected-media'
import { LearnerButton } from '../../../_components/learner-link'
import type { Lesson } from '../../../../../payload-types'


export const dynamic = 'force-dynamic'

interface LessonPageProps {
  surveys: Awaited<ReturnType<typeof readPlacements>>
  lesson: Lesson
  lessons: Awaited<ReturnType<typeof orderedLessons>>
  index: number
  progress: ReturnType<typeof readCourseProgress>
  pdfHref: string | null
  adjacent: Array<{ lesson: { id: number; title: string }; label: string; key: string }>
  course: Awaited<ReturnType<typeof enrolledCourse>>
}

function LessonContent({
  surveys,
  lesson,
  lessons,
  index,
  progress,
  pdfHref,
  adjacent,
  course,
}: LessonPageProps) {
  const media = lesson.attachment && typeof lesson.attachment === 'object' ? lesson.attachment : null

  return (
    <PortalFrame signedIn courseLabel={course.title}>
      <BackTo href={`/learn/${course.id}`}>לשיעורי הקורס</BackTo>
      <PageHeading eyebrow={course.title} title={lesson.title} subtitle={`שיעור ${index + 1} מתוך ${lessons.length}`} />
      <PlacementSurveys surveys={surveys} />
      <Stack sx={{ gap: 'var(--s-5)' }}>
        <Card component="article" variant="outlined">
          <CardContent sx={{
            p: { xs: 'var(--s-5)', sm: 'var(--s-6)' },
            maxWidth: 'var(--reading)', mx: 'auto',
            '& p:first-of-type': { mt: 0 },
            ...readingTextStyles,
            '& .payload-richtext': {
              color: 'var(--ink)',
              '& h1, & h2, & h3, & h4, & h5, & h6, & p, & li, & strong, & em': { color: 'inherit' },
              '& a': { color: 'var(--link-accent)', textDecoration: 'underline' },
              '& hr': { border: 0, borderTop: '1px solid var(--line-paper-ui)' },
              '& blockquote': {
                color: 'var(--ink-muted)', borderInlineStart: '3px solid var(--line-paper-ui)',
                marginInline: 0, paddingInlineStart: 'var(--s-4)',
              },
            },
            '& pre': { whiteSpace: 'pre-wrap' },
            '& img': { maxWidth: '100%' },
          }}>
            {lesson.body && <RichText data={lesson.body} />}
          </CardContent>
        </Card>
        {pdfHref && media && <Card variant="outlined">
          <CardContent sx={{ p: { xs: 'var(--s-5)', sm: 'var(--s-6)' } }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 'var(--s-4)', alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
              <div>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>חומר עזר לשיעור</Typography>
                <Typography color="text.secondary"><bdi>{media.filename}</bdi></Typography>
              </div>
              <Button href={pdfHref} variant="outlined" download={media.filename || 'lesson.pdf'} sx={{ minHeight: 44, minWidth: 44 }}>הורדת קובץ PDF</Button>
            </Stack>
          </CardContent>
        </Card>}
        <LessonProgress courseId={course.id} lessonId={lesson.id} initial={progress} />
        {adjacent.length > 0 && <Box component="nav" aria-label="מעבר בין שיעורים" sx={{ pt: 'var(--s-4)' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 'var(--s-4)' }}>
            {adjacent.map(({ lesson: neighbor, label, key }) => (
              <Card key={key} variant="outlined">
                <CardContent sx={{ p: 'var(--s-4)', '&:last-child': { pb: 'var(--s-4)' } }}>
                  <LearnerButton variant="outlined" fullWidth href={`/learn/${course.id}/${neighbor.id}`}
                    aria-describedby={`lesson-${key}-title`} sx={{ minHeight: 44 }}>{label}</LearnerButton>
                  <Typography id={`lesson-${key}-title`} color="text.secondary" sx={{ mt: 'var(--s-2)', textAlign: 'center' }}>
                    {neighbor.title}
                  </Typography>
                </CardContent>
              </Card>
            ))}
          </Box>
        </Box>}
      </Stack>
    </PortalFrame>
  )
}

export default async function LessonPage({ params }: { params: Promise<{ courseId: string; lessonId: string }> }) {
  const ids = await params
  const courseId = parseId(ids.courseId)
  const lessonId = parseId(ids.lessonId)
  const session = await learnerSession(`/learn/${courseId}/${lessonId}`)
  const course = await enrolledCourse(session, courseId)

  // All lesson-existence and redirect checks happen before any Suspense boundary
  const survey = await readLearnerSurvey(session.payload.db.pool, session.user.id, course.id)
  if (survey?.showBefore) redirect(`/learn/${course.id}`)

  const lessons = await orderedLessons(session, course.id)
  const index = lessons.findIndex(({ id }) => id === lessonId)
  if (index === -1) notFound()

  if (course.format === 'video') {
    if (!youtubeVideoId(lessons[index].youtubeUrl)) notFound()
    redirect(`/learn/${course.id}?lesson=${lessonId}`)
  }

  const { payload, user, overrideAccess } = session
  const docs = await visibleDocs<Lesson>(() => payload.find({
    collection: 'lessons', user, overrideAccess, depth: 1, limit: 1,
    where: { and: [{ id: { equals: lessonId } }, { course: { equals: course.id } }] },
  }))
  const lesson = docs[0]
  if (!lesson) notFound()

  const progress = readCourseProgress(await learnerCourseProgress(payload.db.pool, user.id, [course.id]), course.id)
  const media = lesson.attachment && typeof lesson.attachment === 'object' ? lesson.attachment : null
  const pdfHref = protectedPdfHref(media, course.id, payload.config.serverURL)
  const adjacent = [
    { lesson: lessons[index - 1], label: 'לשיעור הקודם', key: 'previous' },
    { lesson: lessons[index + 1], label: 'לשיעור הבא', key: 'next' },
  ].filter(({ lesson: neighbor }) => !!neighbor)

  const surveys = await readPlacements(session.payload.db.pool, session.user.id, course.id, lesson.id)
  return <LessonContent surveys={surveys} lesson={lesson} lessons={lessons} index={index} progress={progress} pdfHref={pdfHref} adjacent={adjacent} course={course} />
}