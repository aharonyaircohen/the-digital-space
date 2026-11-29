'use client'

import { useSyncExternalStore } from 'react'

const scheduled = new Intl.DateTimeFormat('he-IL', {dateStyle: 'short', timeStyle: 'short'})

function subscribe(onStoreChange: () => void) {
  const id = setInterval(onStoreChange, 30_000)
  return () => clearInterval(id)
}
const now = () => Date.now()
const noClock = () => 0

export function LessonPublishAtCell({
  cellData, rowData,
}: {
  cellData?: string | Date | null
  rowData?: {state?: string}
}) {
  const clock = useSyncExternalStore(subscribe, now, noClock)
  if (rowData?.state !== 'published' || !cellData) return '—'
  const at = cellData instanceof Date ? cellData : new Date(cellData)
  if (!Number.isFinite(at.getTime()) || at.getTime() <= clock) return '—'
  return <span dir="rtl">יפורסם ב-{scheduled.format(at)}</span>
}
