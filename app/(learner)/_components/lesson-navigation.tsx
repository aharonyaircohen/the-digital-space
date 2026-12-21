'use client'

import { useId, useEffect, type MouseEvent, type Ref } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { LearnerButton } from './learner-link'
import { adjacentLessons, lessonHref, type LessonTarget } from './lesson-presentation'

export function plainLessonClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
}

export function LessonNavigation({ courseId, currentId, lessons, onNavigate, onCourseReturn, nextRef }: {
  courseId: number; currentId: number; lessons: readonly LessonTarget[]
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>, target: LessonTarget) => void
  onCourseReturn?: (event: MouseEvent<HTMLAnchorElement>) => void
  nextRef?: Ref<HTMLAnchorElement>
}) {
  const uid = useId()
  const { previous, next } = adjacentLessons(lessons, currentId)
  return <Box component="nav" aria-label="מעבר בין שיעורים" data-lesson-navigation sx={{
    mt: 'var(--s-5)', display: 'flex', flexDirection: { xs: 'column', md: 'row' }, flexWrap: 'wrap',
    gap: 'var(--s-3)', alignItems: { xs: 'stretch', md: 'start' }, minWidth: 0,
  }}>
    {([{ target: next, label: 'השיעור הבא', key: 'next', variant: 'contained' },
      { target: previous, label: 'השיעור הקודם', key: 'previous', variant: 'outlined' }] as const).map(({ target, label, key, variant }) => <Box key={key} sx={{
        minWidth: 0, flex: { md: '1 1 10rem' }, display: 'grid', gap: 'var(--s-2)',
      }}>
      {target ? <LearnerButton ref={key === 'next' ? nextRef : undefined} variant={variant} disableElevation
        href={lessonHref(courseId, target)} aria-describedby={`${uid}-${key}`} sx={{ minHeight: 44, minWidth: 44, whiteSpace: 'normal' }}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => { if (plainLessonClick(event)) onNavigate?.(event, target) }}>{label}</LearnerButton>
        : <Button variant={variant} disabled sx={{ minHeight: 44, minWidth: 44, whiteSpace: 'normal' }}>{label}</Button>}
      {target && <Typography id={`${uid}-${key}`} component="span" variant="body2" color="text.secondary"
        sx={{ textAlign: 'start', overflowWrap: 'anywhere' }}>{target.title}</Typography>}
    </Box>)}
    <LearnerButton variant="text" href={`/learn/${courseId}`} sx={{ minHeight: 44, minWidth: 44, whiteSpace: 'normal', marginInlineStart: { md: 'auto' } }}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => { if (plainLessonClick(event)) onCourseReturn?.(event) }}>חזרה לעמוד הקורס</LearnerButton>
  </Box>
}

/** A written lesson is a committed route; focus its heading after mount. */
export function WrittenLessonFocus() {
  useEffect(() => { document.querySelector<HTMLElement>('main h1')?.focus() }, [])
  return null
}
