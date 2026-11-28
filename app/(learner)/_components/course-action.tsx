'use client'

import { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import NextLink, { useLinkStatus } from 'next/link'
import { readVideoSelection, videoSelectionKey } from './video-selection'

export function CourseAction({ courseId, learnerId, title, availableLessonIds, resumeLessonId }: {
  courseId: number
  learnerId: number
  title: string
  availableLessonIds: number[]
  resumeLessonId: number | null
}) {
  const key = videoSelectionKey(learnerId, courseId)
  const [saved, setSaved] = useState<{ key: string; lessonId: number | null }>()
  useEffect(() => {
    setSaved({ key, lessonId: readVideoSelection(key) })
  }, [key])
  const label = resumeLessonId !== null ? 'המשך מאיפה שעצרתי' : saved?.key === key && saved.lessonId !== null && availableLessonIds.includes(saved.lessonId)
    ? 'המשך לקורס' : 'כניסה לקורס'
  return <Button component={NextLink} prefetch={false} variant="contained" href={resumeLessonId !== null ? `/learn/${courseId}/${resumeLessonId}` : `/learn/${courseId}`} fullWidth
    aria-label={`${label}: ${title}`} sx={{ minHeight: 46 }}>
    {label}<CourseNavigationStatus />
  </Button>
}

/** Render feedback only while the App Router is actually waiting on this link. */
function CourseNavigationStatus() {
  const { pending } = useLinkStatus()
  return <Box component="span" role="status" aria-live="polite" aria-atomic="true"
    sx={{ minWidth: '5ch', marginInlineStart: 0.75, textAlign: 'center' }}>
    {pending ? 'טוען…' : ''}
  </Box>
}
