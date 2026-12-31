import type {Pool} from '../../database/transaction.ts'
import {readinessCourseSlug,validReadiness,type ReadinessEvidence} from './policy.ts'
type Reader = Pick<Pool, 'query'>

/** Extra condition only: unrelated courses retain their existing conversion policy.
 * Call lock=true only inside a transaction. The shared readiness advisory lock then covers provider
 * submission, so invalidation either commits first or waits until that submission ends.
 */
export async function conversionCohortReady(db: Reader, courseId: number, cohortId: number | null, lock = false): Promise<boolean> {
  if (lock) await db.query('SELECT pg_advisory_xact_lock(2026123015,$1)', [courseId])
  const {rows: [course]} = await db.query<{slug: string}>('SELECT slug FROM courses WHERE id=$1', [courseId])
  if (!course) return false
  if (course.slug !== readinessCourseSlug) return true
  if (!Number.isSafeInteger(cohortId) || !cohortId || cohortId < 1) return false
  const {rows} = await db.query<ReadinessEvidence & {checkedAt: Date}>(`SELECT
      c.slug AS "courseSlug", h.starts_at AS "cohortStartsAt", c.schedule_starts_at AS "courseStartsAt",
      r.approved_starts_at AS "approvedStartsAt", r.approved_at AS "approvedAt",
      (a.role='admin' AND NOT a.disabled) AS "approvedByActiveAdmin",
      r.invalidated_at AS "invalidatedAt", clock_timestamp() AS "checkedAt"
    FROM courses c JOIN course_cohorts h ON h.course_id=c.id
    JOIN cohort_email_readiness r ON r.cohort_id=h.id AND r.course_id=c.id
    JOIN users a ON a.id=r.approved_by_id
    WHERE c.id=$1 AND c.slug=$3 AND h.id=$2 AND r.invalidated_at IS NULL`, [courseId, cohortId, readinessCourseSlug])
  return rows.some(row => validReadiness(row, row.checkedAt))
}
