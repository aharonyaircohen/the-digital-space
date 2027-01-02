import type { Pool } from '../database/transaction'
import type { SeedEmail } from './masa-cycle2'

export async function seedDraftEmail(db: Pick<Pool, 'query'>, courseId: number, email: SeedEmail) {
  const values = [courseId, email.key, email.title, email.trigger, email.sendAt ?? null, email.sendUntil ?? null,
    email.subject, email.body, email.ctaLabel ?? null, email.ctaUrl ?? null, email.status ?? 'draft']
  const inserted = await db.query(`
    INSERT INTO course_emails (course_id, key, title, trigger, send_at, send_until, subject, body, cta_label, cta_url, status)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    ON CONFLICT (course_id, key) DO NOTHING`, values)
  if (inserted.rowCount) return 'created'

  // PostgreSQL rechecks status after acquiring the row lock, including after a concurrent approval.
  const updated = await db.query(`
    UPDATE course_emails
    SET title=$3, trigger=$4, send_at=$5, send_until=$6, subject=$7, body=$8,
      cta_label=$9, cta_url=$10, status=$11, updated_at=now()
    WHERE course_id=$1 AND key=$2 AND status='draft'`, values)
  return updated.rowCount ? 'updated' : 'skipped'
}
