import type { Where } from 'payload'

/**
 * Central content-visibility module (KOD-VIS PR1).
 *
 * Single canonical rule for publication visibility across content kinds.
 * This module owns three decision forms (same rule, different shapes):
 * - Pure predicate (`contentIsVisible`) for in-memory decisions.
 * - Payload Where (`visibilityWhere`) for collection access queries.
 * - SQL fragment (`visibilitySql`) for raw pg queries.
 *
 * Responsibilities (baseline, PR1):
 * - Publication state/release-time visibility only.
 * - Viewer is an explicit input to every decision so PR2 can change the
 *   central resolver without changing call sites; PR1 baseline behavior is the
 *   same for every viewer.
 *
 * NOT this module's responsibility (enforced elsewhere):
 * - Enrollment / course access gates.
 * - Attachment/media ownership gates.
 * - Role/admin checks.
 *
 * Adding a new content kind: define a `ContentDescriptor` (no switches).
 * A scheduleable kind provides publishAt field+column; a state-only kind omits them.
 *
 * SQL binding contract: `visibilitySql` requires the caller's shared `parameters`
 * bind-values array for the same statement. PR1 emits only static literals and never
 * appends to the array, but the contract lets PR2 add a bound value and reference its
 * $N slot without changing call sites. No untrusted SQL/identifiers are interpolated.
 */

export type ContentDescriptor = Readonly<{
  /** Stable kind name (for diagnostics/tests); behavior is driven by fields below. */
  kind: string
  /** Payload/logical field name holding publication state. */
  stateField: string
  /** SQL column name holding publication state. */
  stateColumn: string
  /** Payload/logical field name holding scheduled publish time; omit for state-only content. */
  publishAtField?: string
  /** SQL column name holding scheduled publish time; omit for state-only content. */
  publishAtColumn?: string
  /**
   * Owning-course identifier for enrollment/capability checks.
   * For a course this is its own id; for a lesson it is the parent course relation.
   * Carried now so PR2 capability resolution does not need call-site shape changes.
   */
  courseIdField: string
  /** SQL column for the owning-course identifier (self id for course). */
  courseIdColumn: string
}>

/** Course: published/draft state only (no release schedule). */
export const courseContent: ContentDescriptor = {
  kind: 'course',
  stateField: 'state',
  stateColumn: 'state',
  courseIdField: 'id',
  courseIdColumn: 'id',
}

/** Lesson: published/draft state plus optional publishAt schedule. */
export const lessonContent: ContentDescriptor = {
  kind: 'lesson',
  stateField: 'state',
  stateColumn: 'state',
  publishAtField: 'publishAt',
  publishAtColumn: 'publish_at',
  courseIdField: 'course',
  courseIdColumn: 'course_id',
}

/**
 * Viewer identity for visibility decisions.
 * PR1 baseline only: every viewer gets the same publication rule.
 * `userId` is carried for future DB-resolved capability checks (PR2) and must
 * originate from trusted authenticated server identity (e.g. `req.user`, which
 * may be backed by a validated JWT). Capability/entitlement must never be trusted
 * from a JWT claim or client-supplied flag; PR2 resolves it from the DB.
 */
export type Viewer = Readonly<{
  kind: 'baseline'
  userId?: number
}>

/** Explicit baseline viewer for system/background jobs (no actor). */
export const systemViewer: Viewer = { kind: 'baseline' }

/** Minimal read interface accepted by visibility helpers (Pool/Connection compatible). */
export type DbReader = {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>
}

/**
 * Build a baseline learner viewer. PR1 performs NO DB query and adds NO behavior:
 * it only carries the trusted authenticated server user id (e.g. from `req.user`,
 * including validated-JWT-backed identity). The db dependency is accepted now so PR2
 * can resolve an active-enrollment capability from DB without changing call sites.
 * Future capability must be resolved from DB (never a JWT claim/client-supplied flag)
 * and restricted to active enrollments.
 */
export async function learnerViewer(_db: DbReader, userId: number): Promise<Viewer> {
  void _db
  return { kind: 'baseline', userId }
}

function isPublishedState(state: unknown): boolean {
  return state === 'published'
}

function readField(row: Record<string, unknown>, field: string, column?: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, field)) return row[field]
  if (column && Object.prototype.hasOwnProperty.call(row, column)) return row[column]
  return undefined
}

/**
 * Pure publication-visibility predicate. One canonical rule:
 * - non-published => false
 * - state-only content (no publishAt field) => true when published
 * - scheduled content: null/undefined/empty publishAt => released;
 *   valid timestamp <= at => released (equality included); invalid/future => not released.
 *
 * Reads by descriptor field name, falling back to SQL column name so callers may
 * pass either Payload-shaped or DB-shaped rows.
 */
export function contentIsVisible(
  descriptor: ContentDescriptor,
  row: Record<string, unknown>,
  at: Date,
  _viewer: Viewer,
): boolean {
  void _viewer
  if (!isPublishedState(readField(row, descriptor.stateField, descriptor.stateColumn))) return false
  if (!descriptor.publishAtField) return true
  const publishAt = readField(row, descriptor.publishAtField, descriptor.publishAtColumn)
  if (publishAt === null || publishAt === undefined || publishAt === '') return true
  const scheduled = publishAt instanceof Date ? publishAt.getTime() : Date.parse(String(publishAt))
  return Number.isFinite(scheduled) && scheduled <= at.getTime()
}

/** Payload Where for publication visibility. Shape is driven by the descriptor. */
export function visibilityWhere(descriptor: ContentDescriptor, now: Date, _viewer: Viewer): Where {
  void _viewer
  const published: Where = { [descriptor.stateField]: { equals: 'published' } }
  if (!descriptor.publishAtField) return published
  const at = now.toISOString()
  return {
    and: [
      published,
      {
        or: [
          { [descriptor.publishAtField]: { exists: false } },
          { [descriptor.publishAtField]: { less_than_equal: at } },
        ],
      },
    ],
  }
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

function assertIdent(value: string, label: string): string {
  if (!IDENT.test(value)) throw new Error(`Invalid SQL ${label}: ${value}`)
  return value
}

export type SqlClock = 'now()' | 'clock_timestamp()' | Readonly<{ cte: string; column: string }>

function renderClock(clock: SqlClock): string {
  if (clock === 'now()' || clock === 'clock_timestamp()') return clock
  if (clock && typeof clock === 'object' && 'cte' in clock && 'column' in clock) {
    return `${assertIdent(clock.cte, 'clock cte')}.${assertIdent(clock.column, 'clock column')}`
  }
  throw new Error('Invalid SQL clock')
}

function publishedStateSql(descriptor: ContentDescriptor, alias: string): string {
  return `${alias}.${assertIdent(descriptor.stateColumn, 'state column')} = 'published'`
}

export type VisibilitySqlForm = 'released' | 'scheduled' | 'published_state'

export type VisibilitySqlOptions = Readonly<{
  /** Table/CTE alias used in the query (validated identifier). */
  alias: string
  /** Query-time clock. Default `'now()'`. No arbitrary SQL accepted. */
  clock?: SqlClock
  /**
   * Which visibility form to emit (default `'released'`).
   * - `published_state`: state-only membership (`state='published'`).
   * - `released`: published and release time passed / no schedule.
   * - `scheduled`: published with a future schedule (`publish_at > clock`).
   * For state-only descriptors, `released` equals `published_state` and
   * `scheduled` is intentionally impossible (`FALSE`) because there is no schedule.
   */
  form?: VisibilitySqlForm
  /**
   * Shared query bind-values array for the same SQL statement. Required so PR2 can
   * append a bound value and reference its $N slot without changing call sites.
   * PR1 emits only static literals and NEVER appends/mutates this array; callers pass
   * the actual array they use for the query. No untrusted SQL is interpolated.
   */
  parameters: unknown[]
}>

/**
 * SQL visibility fragment for raw pg queries. One canonical rule, three forms.
 * Identifiers/clock are validated; no untrusted SQL is interpolated.
 * The viewer is explicit (required) for PR2 resolver plumbing (PR1 baseline ignores it).
 * `options.parameters` is the shared bind-values contract (see VisibilitySqlOptions); PR1
 * does not append to it.
 */
export function visibilitySql(
  descriptor: ContentDescriptor,
  options: VisibilitySqlOptions,
  viewer: Viewer,
): string {
  void viewer
  const alias = assertIdent(options.alias, 'alias')
  const form = options.form ?? 'released'
  if (form !== 'released' && form !== 'scheduled' && form !== 'published_state') {
    throw new Error(`Invalid visibility form: ${String(form)}`)
  }
  const stateSql = publishedStateSql(descriptor, alias)

  if (form === 'published_state') return stateSql

  if (!descriptor.publishAtColumn) {
    // State-only content has no schedule: released == published, scheduled is impossible.
    return form === 'released' ? stateSql : 'FALSE'
  }

  const col = `${alias}.${assertIdent(descriptor.publishAtColumn, 'publishAt column')}`
  const clock = renderClock(options.clock ?? 'now()')
  if (form === 'released') return `${stateSql} AND (${col} IS NULL OR ${col} <= ${clock})`
  return `${stateSql} AND ${col} IS NOT NULL AND ${col} > ${clock}`
}

/** Query-time clock; never cache a JS timestamp for learner visibility. */
export async function databaseNow(db: DbReader): Promise<Date> {
  const { rows } = await db.query('SELECT now() AS now')
  return new Date(rows[0].now as Date)
}
