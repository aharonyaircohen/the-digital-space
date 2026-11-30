import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import NextLink from 'next/link'
import { CheckMark, LessonNumber } from './lesson-card'
import { isLessonComplete, lessonOutlineHeading, noLessonsCopy } from './lesson-outline-copy'

export { CheckMark, LessonNumber } from './lesson-card'
export { isLessonComplete, lessonOutlineHeading, noLessonsCopy } from './lesson-outline-copy'

export function LessonOutline({ courseId, lessons, completedLessonIds }: {
  courseId: number
  lessons: { id: number; title: string }[]
  completedLessonIds: readonly number[]
}) {
  return <>
    <Typography id="lesson-outline" component="h2" variant="h2" sx={{
      mb: 1.5, fontFamily: 'var(--font-heading)', fontWeight: 500, fontSize: 'var(--fs-h3)',
    }}>{lessonOutlineHeading}</Typography>
    {lessons.length === 0 ? <Card component="p" role="status" variant="outlined" sx={{
      m: 0, maxWidth: 640, px: 2.25, py: 2, color: 'var(--ink-muted)',
    }}>{noLessonsCopy}</Card> : (
      <Box component="ol" aria-labelledby="lesson-outline" sx={{
        m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.25, maxWidth: 720,
      }}>
        {lessons.map((lesson, i) => {
          const done = isLessonComplete(completedLessonIds, lesson.id)
          return <Card component="li" variant="outlined" key={lesson.id} sx={{ borderRadius: 'var(--r-md)' }}>
            <CardContent sx={{
              display: 'flex', alignItems: 'center', gap: 1.5, py: 1.5, px: 2,
              '&:last-child': { pb: 1.5 },
            }}>
              <LessonNumber index={i + 1} />
              {done && <CheckMark />}
              <Link component={NextLink} href={`/learn/${courseId}/${lesson.id}`} sx={{
                minHeight: 44, display: 'flex', alignItems: 'center', flex: '1 1 auto', py: 0.5,
                fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--ink)',
              }} aria-label={done ? `${lesson.title}, הושלם` : undefined}>{lesson.title}</Link>
            </CardContent>
          </Card>
        })}
      </Box>
    )}
  </>
}
