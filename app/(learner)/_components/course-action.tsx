'use client'

import { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import { readVideoSelection, videoSelectionKey } from './video-selection'

export function CourseAction({ courseId, learnerId, title, availableLessonIds }: {
  courseId: number
  learnerId: number
  title: string
  availableLessonIds: number[]
}) {
  const key = videoSelectionKey(learnerId, courseId)
  const [saved, setSaved] = useState<{ key: string; lessonId: number | null }>()
  useEffect(() => {
    setSaved({ key, lessonId: readVideoSelection(key) })
  }, [key])
  const label = saved?.key === key && saved.lessonId !== null && availableLessonIds.includes(saved.lessonId)
    ? 'המשך לקורס' : 'כניסה לקורס'
  return <Button variant="contained" href={`/learn/${courseId}`} fullWidth
    aria-label={`${label}: ${title}`} sx={{ minHeight: 46 }}>
    {label}
  </Button>
}
