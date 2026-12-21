import type { Where } from 'payload'

/**
 * Canonical publication visibility: predicate, Payload Where and bound SQL.
 * Learner capability is resolved from the database, never from JWT/client flags.
 * Preview scope contains only actively enrolled draft courses. Public/system
 * viewers always use baseline publication and release-time rules.
 * Add content kinds by describing their state, schedule and owning-course fields.
 * Enrollment, roles and attachment ownership remain separate access gates.
 */

export type ContentDescriptor = Readonly<{
  /** Stable kind name (for diagnostics/tests); behavior is driven by fields below. */
  kind: string
  excludeArchived?: boolean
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
   * Used consistently by predicate, Where and SQL preview scope checks.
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
  excludeArchived: true,
  stateField: 'state',
  stateColumn: 'state',
  publishAtField: 'publishAt',
  publishAtColumn: 'publish_at',
  courseIdField: 'course',
  courseIdColumn: 'course_id',
}

/** Public CMS system articles: published and not archived; no learner preview. */
export const siteSystemContent: ContentDescriptor = {
  kind: 'site-system', excludeArchived: true,
  stateField: '_status', stateColumn: '_status',
  courseIdField: 'id', courseIdColumn: 'id',
}

export type Viewer = Readonly<{
  kind: 'baseline' | 'learner'
  userId?: number
  /** Authoritative active draft enrollment scope, resolved server-side only. */
  previewCourseIds?: readonly number[]
}>

/** Public and system contexts never resolve learner capabilities. */
export const systemViewer: Viewer = { kind: 'baseline' }

export type DbReader = {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>
}

export async function learnerViewer(db: DbReader, userId: number): Promise<Viewer> {
  const { rows } = await db.query(`
    SELECT e.course_id FROM users u
      JOIN enrollments e ON e.user_id=u.id AND e.revoked_at IS NULL
      JOIN courses c ON c.id=e.course_id
      WHERE u.id=$1 AND u.role='learner' AND NOT u.disabled
        AND u.can_preview_drafts AND c.state='draft'`, [userId])
  return { kind: 'learner', userId, previewCourseIds: rows.map(row => Number(row.course_id)) }
}

function previewIds(viewer: Viewer): readonly number[] {
  return viewer.kind === 'learner' ? viewer.previewCourseIds ?? [] : []
}

function ownsPreview(descriptor: ContentDescriptor, row: Record<string, unknown>, viewer: Viewer): boolean {
  const relation = readField(row, descriptor.courseIdField, descriptor.courseIdColumn)
  const id = typeof relation === 'object' && relation !== null && 'id' in relation ? relation.id : relation
  return previewIds(viewer).includes(Number(id))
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
 * - draft => visible only in the resolved preview course scope
 * - other non-published => false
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
  viewer: Viewer,
): boolean {
  if (descriptor.excludeArchived && readField(row, 'archivedAt', 'archived_at')) return false
  const state = readField(row, descriptor.stateField, descriptor.stateColumn)
  if (state === 'draft') return ownsPreview(descriptor, row, viewer)
  if (!isPublishedState(state)) return false
  if (!descriptor.publishAtField) return true
  const publishAt = readField(row, descriptor.publishAtField, descriptor.publishAtColumn)
  if (publishAt === null || publishAt === undefined || publishAt === '') return true
  const scheduled = publishAt instanceof Date ? publishAt.getTime() : Date.parse(String(publishAt))
  return Number.isFinite(scheduled) && scheduled <= at.getTime()
}

/** Payload Where for publication visibility. Shape is driven by the descriptor. */
export function visibilityWhere(descriptor: ContentDescriptor, now: Date, viewer: Viewer): Where {
  const publication = publicationWhere(descriptor, now, viewer)
  return descriptor.excludeArchived ? {and: [{archivedAt: {exists: false}}, ...publication.and ?? [publication]]} : publication
}

function publicationWhere(descriptor: ContentDescriptor, now: Date, viewer: Viewer): Where {
  const baseline = baselineWhere(descriptor, now)
  const ids = previewIds(viewer)
  return ids.length ? {or: [baseline, {and: [
    {[descriptor.stateField]: {equals: 'draft'}},
    {[descriptor.courseIdField]: {in: [...ids]}},
  ]}]} : baseline
}

function baselineWhere(descriptor: ContentDescriptor, now: Date): Where {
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
   * Shared query bind-values array for the same SQL statement. Preview appends
   * course IDs and references their $N slot; baseline leaves the array unchanged.
   * Callers must pass the actual query array. No untrusted SQL is interpolated.
   */
  parameters: unknown[]
}>

/**
 * SQL visibility fragment for raw pg queries. One canonical rule, three forms.
 * Identifiers/clock are validated; no untrusted SQL is interpolated.
 * The explicit viewer supplies the authoritative preview scope. Baseline contexts
 * never append bindings; learner preview uses the shared query parameter array.
 */
export function visibilitySql(descriptor: ContentDescriptor, options: VisibilitySqlOptions, viewer: Viewer): string {
  const publication = publicationSql(descriptor, options, viewer)
  return descriptor.excludeArchived ? `${assertIdent(options.alias, 'alias')}.archived_at IS NULL AND (${publication})` : publication
}

function publicationSql(
  descriptor: ContentDescriptor,
  options: VisibilitySqlOptions,
  viewer: Viewer,
): string {
  const alias = assertIdent(options.alias, 'alias')
  const form = options.form ?? 'released'
  if (form !== 'released' && form !== 'scheduled' && form !== 'published_state') {
    throw new Error(`Invalid visibility form: ${String(form)}`)
  }
  let stateSql = publishedStateSql(descriptor, alias)
  const ids = previewIds(viewer)
  // Scheduled bookkeeping always describes published future lessons only.
  let previewSql: string | undefined
  if (ids.length && form !== 'scheduled') {
    options.parameters.push([...ids])
    previewSql = `${alias}.${assertIdent(descriptor.stateColumn, 'state column')} = 'draft' AND ${alias}.${assertIdent(descriptor.courseIdColumn, 'course column')} = ANY($${options.parameters.length}::int[])`
    if (form === 'published_state' || !descriptor.publishAtColumn) stateSql = `(${stateSql} OR (${previewSql}))`
  }

  if (form === 'published_state') return stateSql

  if (!descriptor.publishAtColumn) {
    // State-only content has no schedule: released == published, scheduled is impossible.
    return form === 'released' ? stateSql : 'FALSE'
  }

  const col = `${alias}.${assertIdent(descriptor.publishAtColumn, 'publishAt column')}`
  const clock = renderClock(options.clock ?? 'now()')
  if (form === 'released') {
    const baseline = `${stateSql} AND (${col} IS NULL OR ${col} <= ${clock})`
    return previewSql ? `((${baseline}) OR (${previewSql}))` : baseline
  }
  return `${stateSql} AND ${col} IS NOT NULL AND ${col} > ${clock}`
}

/** Query-time clock; never cache a JS timestamp for learner visibility. */
export async function databaseNow(db: DbReader): Promise<Date> {
  const { rows } = await db.query('SELECT now() AS now')
  return new Date(rows[0].now as Date)
}
