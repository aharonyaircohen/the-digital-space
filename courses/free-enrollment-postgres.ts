import type {DbReader} from '../content/visibility.ts'
import {chronicDehydrationOpenEnabled, chronicDehydrationSlug} from './chronic-dehydration-policy.ts'

/** Caller owns the transaction. Never reactivate an existing enrollment. */
export async function enrollFreeCourse(db: DbReader, userId: number) {
  if (!chronicDehydrationOpenEnabled()) return {reason: 'unavailable'} as const
  const {rows: users} = await db.query(`SELECT id FROM users WHERE id=$1 AND role='learner'
    AND NOT disabled AND google_subject IS NOT NULL FOR UPDATE`, [userId])
  if (!users.length) return {reason: 'inactive_or_admin'} as const
  const {rows: courses} = await db.query(`SELECT id FROM courses WHERE slug=$1
    AND state='published' AND archived_at IS NULL FOR SHARE`, [chronicDehydrationSlug])
  if (courses.length !== 1) return {reason: 'unavailable'} as const
  const courseId = Number(courses[0].id)
  // Unique (course_id,user_id) plus DO NOTHING coordinates concurrent insertions.
  // Existing-row FOR UPDATE also coordinates with the ordinary revoke UPDATE.
  await db.query(`INSERT INTO enrollments(user_id,course_id) VALUES($1,$2)
    ON CONFLICT (course_id,user_id) DO NOTHING`, [userId, courseId])
  const {rows} = await db.query(`SELECT revoked_at FROM enrollments WHERE user_id=$1
    AND course_id=$2 FOR UPDATE`, [userId, courseId])
  return rows.length === 1 && rows[0].revoked_at === null ? {courseId} : {reason: 'revoked'} as const
}
