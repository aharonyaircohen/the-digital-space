import {JobError} from '../ops/job-error.ts'

export const heartbeatJob = 'outbox'
export const heartbeatStaleMinutes = 15

export type HeartbeatStatus = 'ok' | 'failed'
export type HeartbeatTemplateCounts = {
  due: number
  sent: number
  failed: number
  unknown: number
  expired: number
  skipped: number
  released: number
}
export type HeartbeatTemplates = Record<string, HeartbeatTemplateCounts>

export type JobHeartbeatInput = {
  status: HeartbeatStatus
  errorCode?: string | null
  dryRun: boolean
  templates?: HeartbeatTemplates
  durationMs: number
}

export type JobHeartbeatRow = {
  started_at: Date | string
  finished_at: Date | string
  status: HeartbeatStatus
  error_code: string | null
  dry_run: boolean | null
  templates: HeartbeatTemplates | null
  read_at?: Date | string
}

export type JobLastRun = {
  startedAt: string
  finishedAt: string
  status: HeartbeatStatus
  errorCode: string | null
  dryRun: boolean | null
  templates: HeartbeatTemplates
  stale: boolean
}

export type HeartbeatReader = {
  query: (text: string, values?: unknown[]) => Promise<{rows: JobHeartbeatRow[]}>
}

const iso = (value: Date | string) => new Date(value).toISOString()
const templateCountKeys = ['due', 'sent', 'failed', 'unknown', 'expired', 'skipped', 'released'] as const

export function sanitizeTemplates(templates?: HeartbeatTemplates | null): HeartbeatTemplates {
  const safe: HeartbeatTemplates = {}
  for (const [key, value] of Object.entries(templates ?? {})) {
    const source = (value ?? {}) as Record<string, unknown>
    const counts = {} as HeartbeatTemplateCounts
    for (const field of templateCountKeys) {
      const count = source[field]
      counts[field] = typeof count === 'number' && Number.isFinite(count) ? count : 0
    }
    safe[key] = counts
  }
  return safe
}

export function heartbeatIsStale(row: Pick<JobHeartbeatRow, 'status' | 'finished_at'> | null, now: Date): boolean {
  if (!row || row.status !== 'ok') return true
  return new Date(row.finished_at).getTime() < now.getTime() - heartbeatStaleMinutes * 60_000
}

export function heartbeatIsHealthy(lastRun: Pick<JobLastRun, 'status' | 'stale'> | null): boolean {
  return lastRun !== null && lastRun.status === 'ok' && !lastRun.stale
}

export function lastRunFromRow(row: JobHeartbeatRow, now = new Date(row.read_at ?? Date.now())): JobLastRun {
  return {
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
    status: row.status,
    errorCode: row.error_code,
    dryRun: row.dry_run,
    templates: sanitizeTemplates(row.templates),
    stale: heartbeatIsStale(row, now),
  }
}

export function heartbeatParams(input: JobHeartbeatInput): unknown[] {
  return [
    heartbeatJob,
    input.durationMs,
    input.status,
    input.errorCode ?? null,
    input.dryRun,
    JSON.stringify(sanitizeTemplates(input.templates)),
  ]
}

export async function recordJobHeartbeat(db: HeartbeatReader, input: JobHeartbeatInput): Promise<void> {
  await db.query(`
    INSERT INTO email_job_heartbeats (job, started_at, finished_at, status, error_code, dry_run, templates, updated_at)
    VALUES ($1, now() - make_interval(secs => $2::double precision / 1000), now(), $3, $4, $5, $6::jsonb, now())
    ON CONFLICT (job) DO UPDATE SET
      started_at = EXCLUDED.started_at,
      finished_at = EXCLUDED.finished_at,
      status = EXCLUDED.status,
      error_code = EXCLUDED.error_code,
      dry_run = EXCLUDED.dry_run,
      templates = EXCLUDED.templates,
      updated_at = now()`, heartbeatParams(input))
}

export async function readJobHeartbeat(db: HeartbeatReader, job = heartbeatJob): Promise<JobLastRun | null> {
  const {rows: [row]} = await db.query(`
    SELECT job, started_at, finished_at, status, error_code, dry_run, templates, now() AS read_at
    FROM email_job_heartbeats WHERE job=$1`, [job])
  return row ? lastRunFromRow(row) : null
}

export type HeartbeatState = {dryRun: boolean; templates: HeartbeatTemplates}

export async function runWithHeartbeat(
  db: HeartbeatReader,
  state: HeartbeatState,
  work: () => Promise<void>,
): Promise<void> {
  const runStart = process.hrtime.bigint()
  let status: HeartbeatStatus = 'ok'
  let errorCode: string | null = null
  try {
    await work()
  } catch (error) {
    status = 'failed'
    errorCode = error instanceof JobError ? error.code : 'STEP_FAILED'
    throw error
  } finally {
    const durationMs = Number(process.hrtime.bigint() - runStart) / 1_000_000
    await recordJobHeartbeat(db, {
      status,
      errorCode,
      dryRun: state.dryRun,
      templates: state.templates,
      durationMs,
    })
  }
}
