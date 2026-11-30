import type { Where } from 'payload'
import type { Pool } from '../database/transaction'

/**
 * One release rule for lessons: drafts never reach learners, and a published
 * lesson waits for its scheduled time. NULL means "already released".
 */
export function lessonIsReleased(
  state: string | null | undefined,
  publishAt: string | Date | null | undefined,
  at: Date,
): boolean {
  if (state !== 'published') return false
  if (publishAt === null || publishAt === undefined || publishAt === '') return true
  const scheduled = publishAt instanceof Date ? publishAt.getTime() : Date.parse(publishAt)
  return Number.isFinite(scheduled) && scheduled <= at.getTime()
}

/** Payload access predicate. The caller passes the current database time. */
export function learnerReleasedWhere(now: Date): Where {
  const at = now.toISOString()
  return {
    and: [
      { state: { equals: 'published' } },
      { or: [{ publishAt: { exists: false } }, { publishAt: { less_than_equal: at } }] },
    ],
  }
}

/** Query-time clock; never cache a JS timestamp for learner visibility. */
export async function databaseNow(pool: Pick<Pool, 'query'>): Promise<Date> {
  const { rows } = await pool.query<{ now: Date }>('SELECT now() AS now')
  return new Date(rows[0].now)
}

/** SQL predicate for learner-facing lesson queries, with the alias `l`. */
export const releasedToLearnersSql = `l.state = 'published' AND (l.publish_at IS NULL OR l.publish_at <= now())`
