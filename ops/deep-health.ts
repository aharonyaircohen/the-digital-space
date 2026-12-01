import {heartbeatIsHealthy, type JobLastRun} from '../emails/job-heartbeat.ts'

export type DeepHealthState = {
  database: string
  migrated: boolean
  outbox: {dead: number; overdue: number} | null
  emails: {unknown: number; stuck: number} | null
  storage: string
  lastRun: Pick<JobLastRun, 'status' | 'stale'> | null
}

export function deepHealthOk(state: DeepHealthState): boolean {
  return state.database === 'ok' && state.migrated
    && state.outbox !== null && !state.outbox.dead && !state.outbox.overdue
    && state.emails !== null && !state.emails.unknown && !state.emails.stuck
    && state.storage !== 'unavailable'
    && heartbeatIsHealthy(state.lastRun)
}
