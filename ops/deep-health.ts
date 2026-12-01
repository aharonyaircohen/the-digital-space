import {heartbeatIsHealthy, type JobLastRun} from '../emails/job-heartbeat.ts'

export type DeepHealthState = {
  database: string
  migrated: boolean
  outbox: {dead: number; overdue: number} | null
  emails: {unknown: number; stuck: number} | null
  storage: string
  lastRun: Pick<JobLastRun, 'status' | 'stale'> | null
  // A failed query is not the same as an empty result: the checks below did not all complete.
  queryFailed: boolean
  // Callers may pass the environment flag here or as the second deepHealthOk argument.
  staging?: boolean
}

export type MigrationLedgerStatus = {migrated: boolean; extras: string[]}

// Extra ledger rows (for example a migration that only existed on staging) are reported, but
// only the code migrations in this checkout are required.
export function migrationLedgerStatus(applied: Iterable<string>, required: Iterable<string>): MigrationLedgerStatus {
  const requiredNames = new Set(required)
  const appliedNames = new Set(applied)
  const migrated = [...requiredNames].every(name => appliedNames.has(name))
  const extras = [...appliedNames].filter(name => !requiredNames.has(name)).sort()
  return {migrated, extras}
}

export function deepHealthOk(state: DeepHealthState, staging = state.staging ?? false): boolean {
  // A query failure (for example the final heartbeat read timing out) must never be treated as
  // a successful read with no row, even when staging tolerates a null lastRun.
  if (state.queryFailed) return false
  if (state.database !== 'ok' || !state.migrated) return false
  if (state.outbox === null || state.outbox.dead > 0) return false
  if (state.emails === null || state.emails.unknown > 0 || state.emails.stuck > 0) return false
  if (state.storage === 'unavailable') return false
  // Staging has no outbox cron: there is no fresh heartbeat to require, and overdue pending
  // rows are expected. Every structural check above still applies. This is keyed only to the
  // explicit environment flag, never to EMAIL_SENDING_ENABLED: production dry-run stays strict.
  if (staging) return true
  return state.outbox.overdue === 0 && heartbeatIsHealthy(state.lastRun)
}
