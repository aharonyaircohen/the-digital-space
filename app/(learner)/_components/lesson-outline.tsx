import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import { isLessonComplete, lessonOutlineHeading, noLessonsCopy } from './lesson-outline-copy'

export { isLessonComplete, lessonOutlineHeading, noLessonsCopy } from './lesson-outline-copy'

function CheckMark() {
  return <Box component="span" aria-hidden sx={{
    display: 'grid', placeItems: 'center', width: 22, height: 22, flex: '0 0 auto',
    borderRadius: '50%', bgcolor: 'var(--green)', color: 'var(--paper)',
  }}>
    <Box component="svg" width="12" height="12" viewBox="0 0 12 12" sx={{ display: 'block' }}>
      <path d="M2.2 6.2 4.7 8.7 9.8 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </Box>
  </Box>
}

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
              <Box aria-hidden sx={{
                width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center',
                bgcolor: 'var(--tds-lesson-badge, #e3eeeb)', flex: '0 0 auto',
                fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--ink)',
              }}>{i + 1}</Box>
              {done && <CheckMark />}
              <Link href={`/learn/${courseId}/${lesson.id}`} sx={{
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
