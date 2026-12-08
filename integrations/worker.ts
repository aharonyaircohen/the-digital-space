import { inTransaction, type Connection, type Pool } from '../database/transaction.ts'
import { deliverBrevo, type Contact } from './brevo.ts'
import { deliverGrow } from '../grow/approve.ts'
import type { GrowApprovalConfig } from '../grow/config.ts'
import type { BrevoConfig, EventType } from './config.ts'
import { courseContent, lessonContent, systemViewer, visibilitySql } from '../content/visibility.ts'

export const maxAttempts = 8
export const batchSize = 10
export function backoffSeconds(attempts: number) {
  return Math.min(3600, 60 * 2 ** (attempts - 1))
}
type Event = {id: number; type: EventType | 'grow_approve_transaction'; user_id: number | null; course_id: number | null; attempts: number; payload: {paymentId?: number}}

async function contactFor(db: Connection, event: Event) {
  const {rows: [user]} = await db.query<Pick<Contact, 'email' | 'name' | 'phone' | 'consent'>>(`
    SELECT email, name, phone, COALESCE(marketing_consent,false) AS consent
    FROM users WHERE id=$1 AND role='learner' AND NOT disabled AND NOT test_user FOR SHARE`, [event.user_id])
  if (!user) return null
  // System-job visibility: static fragments, no per-user capability binding (empty parameters).
  const coursePublished = visibilitySql(courseContent, { alias: 'c', parameters: [] }, systemViewer)
  // Draft progress is preview bookkeeping and cannot drive contact deliveries.
  if (event.course_id !== null) {
    const visible = await db.query(`SELECT 1 FROM courses c WHERE c.id=$1 AND ${coursePublished}`, [event.course_id])
    if (!visible.rowCount) return null
  }
  const lessonReleased = visibilitySql(lessonContent, { alias: 'l', clock: 'now()', parameters: [] }, systemViewer)
  const {rows: [{courses, progress}]} = await db.query<Pick<Contact, 'courses' | 'progress'>>(`
    SELECT COALESCE((SELECT string_agg(c.title, ', ' ORDER BY c.id)
      FROM enrollments e JOIN courses c ON c.id=e.course_id WHERE e.revoked_at IS NULL AND e.user_id=$1 AND ${coursePublished}), '') AS courses,
      COALESCE((100 * count(p.lesson_id) / NULLIF(count(l.id),0))::int, 0) AS progress
    FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=$1 AND p.status='completed'
    WHERE l.course_id=$2 AND ${lessonReleased}`, [event.user_id, event.course_id])
  return {...user, courses, progress}
}

export async function workOutbox(pool: Pool, config: BrevoConfig | undefined, send: typeof fetch = fetch, grow?: GrowApprovalConfig) {
  let handled = 0
  for (; handled < batchSize; handled++) {
    const found = await inTransaction(pool, async db => {
      // Keep the row lock until the bounded delivery attempt and state update finish.
      const {rows: [event]} = await db.query<Event>(`
        SELECT id,type,user_id,course_id,attempts,payload FROM domain_events
        WHERE processed_at IS NULL AND status IN ('pending','failed') AND next_attempt_at <= statement_timestamp()::timestamptz(3)
        ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`)
      if (!event) return false
      const finish = (status: string, attempted = false) => db.query(`
        UPDATE domain_events SET status=$2, processed_at=now(), attempts=attempts+$3, last_error=NULL,
          updated_at=now() WHERE id=$1`, [event.id, status, attempted ? 1 : 0])
      const attempts = event.attempts + 1
      const exhausted = attempts >= maxAttempts
      let error: {code:string; permanent?:boolean; retryAfter?:number} | null
      if (event.type === 'grow_approve_transaction') {
        const paymentId = event.payload.paymentId
        const {rows:[payment]} = await db.query<{approval_data:Record<string,unknown> | null}>(
          'SELECT approval_data FROM payments WHERE id=$1 FOR UPDATE', [paymentId])
        const mark = (status: string) => db.query(
          'UPDATE payments SET approve_status=$2,updated_at=now() WHERE id=$1', [paymentId,status])
        if (!grow || !payment?.approval_data) {
          await mark('not_configured')
          await finish('skipped_not_configured')
          return true
        }
        error = await deliverGrow(grow, payment.approval_data, send)
        await mark(!error ? 'sent' : error.permanent || exhausted ? 'failed' : 'retrying')
      } else {
        if (!config) {
          await finish('skipped_not_configured')
          return true
        }
        // Serialize contact upserts across different events for the same learner.
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['brevo-contact:' + event.user_id])
        const contact = await contactFor(db, event)
        if (!contact) {
          await finish('skipped_ineligible')
          return true
        }
        error = await deliverBrevo(config, event.type, contact, send)
      }
      if (!error) {
        await finish('delivered', true)
        return true
      }
      const dead = error.permanent || exhausted
      await db.query(`
        UPDATE domain_events SET status=$2, attempts=$3, last_error=$4,
          next_attempt_at=clock_timestamp()+($5 * interval '1 second'), processed_at=CASE WHEN $6 THEN now() ELSE NULL END,
          updated_at=now() WHERE id=$1`, [event.id, dead ? 'dead' : 'failed', attempts, error.code, Math.max(backoffSeconds(attempts), Math.min(3600, error.retryAfter ?? 0)), dead])
      return true
    })
    if (!found) break
  }
  return handled
}

export async function retryOutbox(pool: Pool, id: number) {
  return inTransaction(pool, async db => {
    const {rows:[event]} = await db.query<Pick<Event,'type'|'payload'>>(`
      UPDATE domain_events SET status='pending', attempts=0, last_error=NULL,
        next_attempt_at=now(), processed_at=NULL, updated_at=now()
      WHERE id=$1 AND status IN ('failed','dead','skipped_not_configured')
      RETURNING type,payload`, [id])
    if (event?.type === 'grow_approve_transaction') {
      await db.query("UPDATE payments SET approve_status='retrying',updated_at=now() WHERE id=$1", [event.payload.paymentId])
    }
    return !!event
  })
}

export async function requeueUnconfigured(pool: Pool) {
  const {rowCount} = await pool.query(`
    UPDATE domain_events SET status='pending', attempts=0, last_error=NULL,
      next_attempt_at=now(), processed_at=NULL, updated_at=now()
    WHERE status='skipped_not_configured'`)
  return rowCount ?? 0
}
