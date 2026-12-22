import type {JobLastRun} from '../emails/job-heartbeat.ts'

export const emailJobStalePrefix = 'Email job has not run since'
export const emailJobCheckFailedText = 'Email job status is unavailable'
export const emailJobRefreshIntervalMs = 60_000

export type EmailJobHeartbeatResult = {lastRun: JobLastRun | null}
export type EmailJobBannerInput = {lastRun: JobLastRun | null; requestFailed?: boolean}

export function emailJobBannerVisible(input: EmailJobBannerInput): boolean {
  if (input.requestFailed) return true
  const lastRun = input.lastRun
  return lastRun === null || lastRun.stale || lastRun.status !== 'ok'
}

function defaultFormatTime(value: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem',
  }).format(new Date(value))
}

export function emailJobBannerText(input: EmailJobBannerInput, formatTime = defaultFormatTime): string {
  if (input.requestFailed) return emailJobCheckFailedText
  const lastRun = input.lastRun
  if (!lastRun) return 'No runs recorded'
  const when = formatTime(lastRun.finishedAt)
  return lastRun.status === 'failed'
    ? emailJobStalePrefix + ' ' + when + ' (Last run failed)'
    : emailJobStalePrefix + ' ' + when
}

export function emailJobRefreshTimer(onRefresh: () => void): () => void {
  const timer = setInterval(onRefresh, emailJobRefreshIntervalMs)
  return () => clearInterval(timer)
}
