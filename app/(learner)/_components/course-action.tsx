'use client'

import { useSyncExternalStore } from 'react'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import NextLink, { useLinkStatus } from 'next/link'
import { subscribeToHydration } from './use-hydrated'
import { readVideoSelection, videoSelectionKey } from './video-selection'

export function CourseAction({ courseId, learnerId, title, availableLessonIds, resumeLessonId }: {
  courseId: number
  learnerId: number
  title: string
  availableLessonIds: number[]
  resumeLessonId: number | null
}) {
  const key = videoSelectionKey(learnerId, courseId)
  const saved = useSyncExternalStore(subscribeToHydration, () => readVideoSelection(key), () => null)
  const label = resumeLessonId !== null ? 'המשך מאיפה שעצרתי' : saved !== null && availableLessonIds.includes(saved)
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
