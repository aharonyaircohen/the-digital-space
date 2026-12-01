'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import type { ProgressResult } from '../../../progress/postgres'
import type { ProgressAction, ProgressStatus, ProgressSummary } from '../../../progress/domain'
import { ProgressMeter } from './progress-meter'

async function saveProgress(courseId: number, lessonId: number, action: ProgressAction, signal?: AbortSignal): Promise<ProgressResult> {
  const response = await fetch('/api/progress-action', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, signal,
    body: JSON.stringify({courseId, lessonId, action}),
  })
  if (!response.ok) throw new Error('Progress unavailable')
  return response.json()
}

export function LessonProgress({courseId, lessonId, initial, onSummary, onStatus}: {
  courseId: number; lessonId: number; initial: ProgressSummary
  onSummary?: (summary: ProgressSummary) => void
  onStatus?: (lessonId: number, status: ProgressStatus) => void
}) {
  const router = useRouter()
  const [summary, setSummary] = useState(initial)
  const [complete, setComplete] = useState(initial.completedLessonIds.includes(lessonId))
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState(false)
  const sending = useRef(false)
  const active = useRef(false)
  const onSummaryRef = useRef(onSummary)
  const onStatusRef = useRef(onStatus)

  // A new inline callback must not restart the lesson view POST.
  useLayoutEffect(() => {
    onSummaryRef.current = onSummary
    onStatusRef.current = onStatus
  }, [onSummary, onStatus])

  const apply = useCallback((result: ProgressResult) => {
    setSummary(result.summary)
    setComplete(result.status === 'completed')
    onSummaryRef.current?.(result.summary)
    // The row badge follows the applied status (view, complete and undo alike).
    onStatusRef.current?.(lessonId, result.status)
  }, [lessonId])

  useEffect(() => {
    active.current = true
    const controller = new AbortController()
    saveProgress(courseId, lessonId, 'view', controller.signal)
      .then(result => { if (!controller.signal.aborted) apply(result) })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { active.current = false; controller.abort() }
  }, [courseId, lessonId, apply])

  async function toggle() {
    if (busy || sending.current) return
    sending.current = true
    setBusy(true)
    setError(false)
    try {
      const result = await saveProgress(courseId, lessonId, complete ? 'undo' : 'complete')
      if (active.current) {
        apply(result)
        if (result.offerAfterSurvey) {
          router.push(`/learn/${courseId}#survey-after`)
          router.refresh()
        }
      }
    } catch {
      setError(true)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return <Box component="section" aria-label="התקדמות בשיעור" sx={{my: 'var(--s-5)'}}>
    <ProgressMeter summary={summary} />
    <Button type="button" variant={complete ? 'outlined' : 'contained'} aria-busy={busy} disabled={busy} onClick={toggle} sx={{minHeight: 44}}>
      {complete ? 'ביטול סימון כהושלם' : 'סימנתי כהושלם'}
    </Button>
    {error && <Alert severity="error" sx={{mt: 1}}>לא ניתן לשמור את ההתקדמות כרגע. אפשר לנסות שוב.</Alert>}
  </Box>
}
