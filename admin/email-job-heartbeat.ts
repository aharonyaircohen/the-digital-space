import type {JobLastRun} from '../emails/job-heartbeat.ts'

export const emailJobStalePrefix = 'משימת המיילים לא רצה מאז'

export type EmailJobHeartbeatResult = {lastRun: JobLastRun | null}

export function emailJobBannerVisible(lastRun: JobLastRun | null): boolean {
  return lastRun === null || lastRun.stale || lastRun.status !== 'ok'
}

function defaultFormatTime(value: string): string {
  return new Intl.DateTimeFormat('he-IL', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem',
  }).format(new Date(value))
}

export function emailJobBannerText(lastRun: JobLastRun | null, formatTime = defaultFormatTime): string {
  if (!lastRun) return emailJobStalePrefix + ' אין ריצה רשומה'
  const when = formatTime(lastRun.finishedAt)
  return lastRun.status === 'failed'
    ? emailJobStalePrefix + ' ' + when + ' (הריצה האחרונה נכשלה)'
    : emailJobStalePrefix + ' ' + when
}
