import type {JobLastRun} from '../emails/job-heartbeat.ts'

export const emailJobStalePrefix = 'משימת המיילים לא רצה מאז'
export const emailJobCheckFailedText = 'משימת המיילים לא רצה מאז לא ניתן לבדוק את מצב המשימה'
export const emailJobRefreshIntervalMs = 60_000

export type EmailJobHeartbeatResult = {lastRun: JobLastRun | null}
export type EmailJobBannerInput = {lastRun: JobLastRun | null; requestFailed?: boolean}

export function emailJobBannerVisible(input: EmailJobBannerInput): boolean {
  if (input.requestFailed) return true
  const lastRun = input.lastRun
  return lastRun === null || lastRun.stale || lastRun.status !== 'ok'
}

function defaultFormatTime(value: string): string {
  return new Intl.DateTimeFormat('he-IL', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem',
  }).format(new Date(value))
}

export function emailJobBannerText(input: EmailJobBannerInput, formatTime = defaultFormatTime): string {
  if (input.requestFailed) return emailJobCheckFailedText
  const lastRun = input.lastRun
  if (!lastRun) return emailJobStalePrefix + ' אין ריצה רשומה'
  const when = formatTime(lastRun.finishedAt)
  return lastRun.status === 'failed'
    ? emailJobStalePrefix + ' ' + when + ' (הריצה האחרונה נכשלה)'
    : emailJobStalePrefix + ' ' + when
}

export function emailJobRefreshTimer(onRefresh: () => void): () => void {
  const timer = setInterval(onRefresh, emailJobRefreshIntervalMs)
  return () => clearInterval(timer)
}
