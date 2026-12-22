'use client'

import {publicLinkProps} from '../../../site/link-policy'
import { useSyncExternalStore } from 'react'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import NextLink, { useLinkStatus } from 'next/link'
import { formatPlaybackTime } from '../../../progress/learner'
import { ContinueHint } from './continue-lesson'
import { subscribeToHydration } from './use-hydrated'
import { buildLessonUrl } from './video-lesson-url'
import { readVideoSelection, videoSelectionKey } from './video-selection'

type ResumeLesson = { id: number; title: string; videoId: string }

export function CourseAction({ courseId, learnerId, title, availableLessonIds, resumeLessonId, resumePositionSeconds = 0, resumeLesson = null, video = false }: {
  courseId: number
  learnerId: number
  title: string
  availableLessonIds: number[]
  resumeLessonId: number | null
  resumePositionSeconds?: number
  resumeLesson?: ResumeLesson | null
  video?: boolean
}) {
  const key = videoSelectionKey(learnerId, courseId)
  const saved = useSyncExternalStore(subscribeToHydration, () => readVideoSelection(key), () => null)
  const hasSavedMinute = resumeLessonId !== null && resumePositionSeconds > 0
  const label = hasSavedMinute ? 'המשך מאיפה שעצרתי'
    : resumeLessonId !== null || (saved !== null && availableLessonIds.includes(saved))
      ? 'המשך לקורס' : 'כניסה לקורס'
  let href = `/learn/${courseId}`
  if (hasSavedMinute && resumeLessonId !== null) {
    // Video recordings use the query-string route; document lessons keep their path.
    href = video ? buildLessonUrl(courseId, resumeLessonId) : `/learn/${courseId}/${resumeLessonId}`
  } else if (resumeLessonId !== null && !video) {
    href = `/learn/${courseId}/${resumeLessonId}`
  }
  const timeLabel = formatPlaybackTime(resumePositionSeconds)
  return <Box>
    {hasSavedMinute && resumeLesson && timeLabel && (
      <ContinueHint target={{lesson: resumeLesson, positionSeconds: resumePositionSeconds, timeLabel}} />
    )}
    <Button component={NextLink} variant="contained" href={href} {...publicLinkProps(href)} fullWidth
      aria-label={`${label}: ${title}`} sx={{ minHeight: 46 }}>
      {label}<CourseNavigationStatus />
    </Button>
  </Box>
}

/** Render feedback only while the App Router is actually waiting on this link. */
function CourseNavigationStatus() {
  const { pending } = useLinkStatus()
  return <Box component="span" role="status" aria-live="polite" aria-atomic="true"
    sx={{ minWidth: '5ch', marginInlineStart: 0.75, textAlign: 'center' }}>
    {pending ? 'טוען…' : ''}
  </Box>
}
