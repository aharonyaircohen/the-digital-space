import { inTransaction, type Pool } from '../database/transaction.ts'
import { growEmail } from './notification.ts'

export async function refundPayment(pool: Pool, id: number, adminId: number, revoke = false) {
  return inTransaction(pool, async db => {
    const {rows:[payment]} = await db.query<{course_id:number|null;user_id:number|null}>(`
      UPDATE payments SET outcome=$2,refunded_at=now(),refunded_by_id=$3,updated_at=now()
      WHERE id=$1 AND paid_at IS NOT NULL AND refunded_at IS NULL
      RETURNING course_id,user_id`, [id,revoke ? 'refunded_access_revoked' : 'refunded_access_kept',adminId])
    if (!payment) return false
    if (revoke && payment.course_id && payment.user_id) {
      await db.query(`UPDATE enrollments SET revoked_at=now(),revoked_reason='grow_refund',updated_at=now()
        WHERE course_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [payment.course_id,payment.user_id])
    }
    return true
  })
}

export async function changeLearnerEmail(pool: Pool, id: number, adminId: number, value: unknown) {
  const email = growEmail(value)
  if (!email) return 'invalid'
  try {
    return await inTransaction(pool, async db => {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['student-email:' + email])
      const {rowCount} = await db.query(`UPDATE users
        SET email=$2,login_email_changed_at=now(),login_email_changed_by_id=$3,updated_at=now()
        WHERE id=$1 AND role='learner' AND google_subject IS NULL AND lower(btrim(email))<>$2
          AND NOT EXISTS (SELECT 1 FROM users WHERE lower(btrim(email))=$2)`, [id,email,adminId])
      return rowCount ? 'updated' : 'unchanged'
    })
  } catch (error) {
    if ((error as {code?:string})?.code === '23505') return 'unchanged'
    throw error
  }
}
