import {chronicLessonTitle, chronicResourceLabels, chronicReferralVisible} from '../../../../../courses/chronic-dehydration-presentation'
import {chronicReferralAvailable} from '../../../../../courses/chronic-dehydration-referral'
import {CourseWaitlistReferral} from '../../../_components/course-waitlist-referral'
import {metadataForContent} from '../../../../../site/seo'
import {readPlacements} from '../../../../../surveys/runtime'
import {PlacementSurveys} from '../../../_components/placement-surveys'
import { readLearnerSurvey } from '../../../../../surveys/postgres'
import { notFound, redirect } from 'next/navigation'
import { lessonOutline } from '../../../_components/lesson-presentation'
import { LessonBody } from '../../../_components/lesson-body'
import { LessonNavigation, WrittenLessonFocus } from '../../../_components/lesson-navigation'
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
import type { Lesson } from '../../../../../payload-types'


export const dynamic = 'force-dynamic'

interface LessonPageProps {
  referral: boolean
  surveys: Awaited<ReturnType<typeof readPlacements>>
  lesson: Lesson
  lessons: Awaited<ReturnType<typeof orderedLessons>>
  index: number
  progress: ReturnType<typeof readCourseProgress>
  pdfHref: string | null
  course: Awaited<ReturnType<typeof enrolledCourse>>
}

function LessonContent({
  referral,
  surveys,
  lesson,
  lessons,
  index,
  progress,
  pdfHref,
  course,
}: LessonPageProps) {
  const media = lesson.attachment && typeof lesson.attachment === 'object' ? lesson.attachment : null

  return (
    <PortalFrame signedIn courseLabel={course.title}>
      <BackTo href={`/learn/${course.id}`}>חזרה לעמוד הקורס</BackTo>
      <WrittenLessonFocus />
      <PageHeading eyebrow={course.title} title={lesson.title} subtitle={`שיעור ${index + 1} מתוך ${lessons.length}`} />
      <PlacementSurveys surveys={surveys} />
      <Stack sx={{ gap: 'var(--s-5)' }}>
        <LessonBody body={lesson.body} title={lesson.title} resourceLabels={chronicResourceLabels(course.slug || '')} preserveHeadings={!!chronicResourceLabels(course.slug || '')} framed />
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
        {referral && <CourseWaitlistReferral />}
        <LessonProgress courseId={course.id} lessonId={lesson.id} initial={progress} />
        <LessonNavigation courseId={course.id} currentId={lesson.id}
          lessons={lessonOutline(lessons, course.format === 'video')} />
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
    // The approved closing unit is written-only; it stays on this lesson page.
    if (youtubeVideoId(lessons[index].youtubeUrl)) redirect(`/learn/${course.id}?lesson=${lessonId}`)
    if (!lessons[index].body?.root?.children?.length) notFound()
  }

  const { payload, user, overrideAccess } = session
  const docs = await visibleDocs<Lesson>(() => payload.find({
    collection: 'lessons', user, overrideAccess, depth: 1, limit: 1,
    where: { and: [{ id: { equals: lessonId } }, { course: { equals: course.id } }] },
  }))
  const lesson = docs[0]
  if (!lesson) notFound()
  lesson.title = chronicLessonTitle(lesson.title, course.slug || '')

  const progress = readCourseProgress(await learnerCourseProgress(payload.db.pool, user.id, [course.id]), course.id)
  const media = lesson.attachment && typeof lesson.attachment === 'object' ? lesson.attachment : null
  const pdfHref = protectedPdfHref(media, course.id, payload.config.serverURL)

  const surveys = await readPlacements(session.payload.db.pool, session.user.id, course.id, lesson.id)
  const referral = chronicReferralVisible(course.slug || '', lesson.id, lessons.at(-1)?.id, await chronicReferralAvailable(payload.db.pool, course.slug || ''))
  return <LessonContent referral={referral} surveys={surveys} lesson={lesson} lessons={lessons} index={index} progress={progress} pdfHref={pdfHref} course={course} />
}
export const metadata = metadataForContent({path: '/learn', title: 'המרחב הדיגיטלי', robots: {index: false, follow: false}})
