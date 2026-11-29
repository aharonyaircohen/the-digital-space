import type { Pool } from '../database/transaction.ts'
import type { EmailConfig } from './config.ts'
import { courseUrl, unsubscribeUrl } from './links.ts'
import type { EmailProvider } from './provider.ts'
import { contentProblems, firstName, renderEmail } from './render.ts'
import { defaultWindowHours, isOpen, qualifies, windowEnd, type Timing, type Trigger } from './schedule.ts'

export const sendBatch = 200
export const maxSendAttempts = 3
export const stuckSendingMinutes = 15
export function retryDelaySeconds(attempts: number) {
  return 300 * attempts
}

type Template = {id: number; course_id: number; key: string; trigger: Trigger; send_at: Date | null; send_until: Date | null;
  not_before: Date | null; subject: string; body: string; cta_label: string | null; cta_url: string | null; course_title: string}
type Candidate = {user_id: number; created_at: Date; email: string; name: string | null; send_id: number | null}
type Claim = {id: number; attempts: number; idempotency_key: string}
type Stats = {due: number; sent: number; failed: number; unknown: number; expired: number; skipped: number}
export type EmailRunSummary = {disabled?: boolean; heldAsUnknown: number; templates: Record<string, Stats>; dryRun: boolean}

function timing(template: Template): Timing {
  return {trigger: template.trigger, sendAt: template.send_at, sendUntil: template.send_until, notBefore: template.not_before}
}

// Rechecked atomically when a delivery is claimed, using the database clock at that moment:
// the template is approved and its window open, the course is published, and the learner is
// active, enrolled, not revoked and not unsubscribed. $1 = template id, $2 = user id.
const deadline = `COALESCE(t.send_until, CASE WHEN t.trigger='scheduled' THEN t.send_at + interval '${defaultWindowHours} hours' END, 'infinity'::timestamptz)`
const eligible = `
  FROM course_emails t
  JOIN courses c ON c.id=t.course_id AND c.state='published'
  JOIN enrollments e ON e.course_id=t.course_id AND e.user_id=$2 AND e.revoked_at IS NULL AND e.emails_unsubscribed_at IS NULL
  JOIN users u ON u.id=e.user_id AND u.role='learner' AND NOT u.disabled
  WHERE t.id=$1 AND t.status='approved'
    AND (t.trigger='enrollment' OR t.send_at <= clock_timestamp())
    AND clock_timestamp() < ${deadline}
    AND e.created_at < ${deadline}
    AND (t.trigger<>'enrollment' OR t.not_before IS NULL OR e.created_at >= t.not_before)`

// A row left in 'sending' means the process died mid-delivery; the provider may have sent it.
export async function holdInterruptedSends(pool: Pool) {
  const {rowCount} = await pool.query(`UPDATE email_sends SET status='unknown', last_error='interrupted', updated_at=now()
    WHERE status='sending' AND updated_at < now() - interval '${stuckSendingMinutes} minutes'`)
  return rowCount ?? 0
}

// Sends every approved, open course email to each eligible enrollment at most once. The
// (course_email_id, user_id) unique index is the idempotency key. A row is committed as 'sending'
// before the provider call; an ambiguous outcome is held as 'unknown' for an admin, never resent.
export async function workEmails(pool: Pool, config: EmailConfig, provider: EmailProvider, now = new Date(),
  clock: () => Date = () => new Date()): Promise<EmailRunSummary> {
  const summary: EmailRunSummary = {templates: {}, dryRun: provider.dryRun, heldAsUnknown: 0}
  if (!config.enabled || !config.serverURL || !config.linkSecret) return {...summary, disabled: true}
  const {serverURL, linkSecret} = config
  if (!provider.dryRun) summary.heldAsUnknown = await holdInterruptedSends(pool)
  const {rows: templates} = await pool.query<Template>(`
    SELECT t.id, t.course_id, t.key, t.trigger, t.send_at, t.send_until, t.not_before, t.subject, t.body,
      t.cta_label, t.cta_url, c.title AS course_title
    FROM course_emails t JOIN courses c ON c.id=t.course_id
    WHERE t.status='approved' AND c.state='published'
    ORDER BY t.send_at NULLS FIRST, t.id`)
  let remaining = sendBatch
  for (const template of templates) {
    if (remaining <= 0) break
    const when = timing(template)
    if (!isOpen(when, now)) continue
    const stats: Stats = {due: 0, sent: 0, failed: 0, unknown: 0, expired: 0, skipped: 0}
    summary.templates[`${template.course_id}:${template.key}`] = stats
    if (contentProblems({subject: template.subject, body: template.body, ctaLabel: template.cta_label, ctaUrl: template.cta_url}).length) {
      stats.skipped++
      continue
    }
    const end = windowEnd(when)
    const {rows: candidates} = await pool.query<Candidate>(`
      SELECT e.user_id, e.created_at, u.email, u.name, s.id AS send_id
      FROM enrollments e JOIN users u ON u.id=e.user_id
      LEFT JOIN email_sends s ON s.course_email_id=$1 AND s.user_id=e.user_id
      WHERE e.course_id=$2 AND e.revoked_at IS NULL AND e.emails_unsubscribed_at IS NULL
        AND u.role='learner' AND NOT u.disabled
        AND (s.id IS NULL OR (s.status='failed' AND s.attempts < $3 AND s.next_attempt_at <= $4))
        AND ($5::timestamptz IS NULL OR e.created_at >= $5)
        AND ($6::timestamptz IS NULL OR e.created_at < $6)
        AND ($8::text[] IS NULL OR lower(btrim(u.email)) = ANY($8::text[]))
      ORDER BY e.created_at, e.user_id LIMIT $7`,
    [template.id, template.course_id, maxSendAttempts, now, template.trigger === 'enrollment' ? template.not_before : null, end, remaining, config.allowlist])
    for (const candidate of candidates) {
      if (!qualifies(when, candidate.created_at, now)) continue
      stats.due++
      const link = unsubscribeUrl(serverURL, linkSecret, candidate.user_id, template.course_id)
      const rendered = renderEmail(
        {subject: template.subject, body: template.body, ctaLabel: template.cta_label, ctaUrl: template.cta_url},
        {firstName: firstName(candidate.name), courseTitle: template.course_title, courseUrl: courseUrl(serverURL, template.course_id), unsubscribeUrl: link},
      )
      if (provider.dryRun) continue
      const {rows: [claim]} = candidate.send_id === null
        ? await pool.query<Claim>(`
          INSERT INTO email_sends(course_email_id, user_id, course_id, status, attempts, next_attempt_at)
          SELECT t.id, e.user_id, t.course_id, 'sending', 1, now() ${eligible}
          ON CONFLICT (course_email_id, user_id) DO NOTHING RETURNING id, attempts, idempotency_key`,
        [template.id, candidate.user_id])
        : await pool.query<Claim>(`
          UPDATE email_sends s SET status='sending', attempts=s.attempts+1, updated_at=now()
          WHERE s.id=$3 AND s.course_email_id=$1 AND s.user_id=$2 AND s.status='failed' AND s.attempts < $4
            AND s.next_attempt_at <= clock_timestamp() AND EXISTS (SELECT 1 ${eligible})
          RETURNING id, attempts, idempotency_key`, [template.id, candidate.user_id, candidate.send_id, maxSendAttempts])
      if (!claim) continue
      remaining--
      if (end && clock() >= end) {
        stats.expired++
        await pool.query(`UPDATE email_sends SET status='expired', last_error='window_closed', updated_at=now() WHERE id=$1`, [claim.id])
        continue
      }
      const result = await provider.send({...rendered, to: {email: candidate.email.trim(), name: candidate.name ?? ''},
        unsubscribeUrl: link, tags: ['course-' + template.course_id, template.key], idempotencyKey: claim.idempotency_key})
      if (result.ok) {
        stats.sent++
        await pool.query(`UPDATE email_sends SET status='sent', sent_at=now(), provider_message_id=$2, last_error=$3, updated_at=now() WHERE id=$1`,
          [claim.id, result.messageId, result.note ?? null])
      } else if (result.outcome === 'unknown') {
        stats.unknown++
        await pool.query(`UPDATE email_sends SET status='unknown', last_error=$2, updated_at=now() WHERE id=$1`, [claim.id, result.code])
      } else {
        stats.failed++
        const dead = result.outcome === 'rejected' || claim.attempts >= maxSendAttempts
        await pool.query(`UPDATE email_sends SET status=$2, last_error=$3, next_attempt_at=now()+($4 * interval '1 second'), updated_at=now() WHERE id=$1`,
          [claim.id, dead ? 'dead' : 'failed', result.code, retryDelaySeconds(claim.attempts)])
      }
      if (remaining <= 0) break
    }
  }
  return summary
}

// Admin reconciliation for held deliveries. 'sent' records a delivery confirmed in the provider log;
// 'resend' releases it for one more attempt with the same idempotency key.
export async function resolveEmailSend(pool: Pool, id: number, resolution: 'sent' | 'resend') {
  const {rowCount} = resolution === 'sent'
    ? await pool.query(`UPDATE email_sends SET status='sent', sent_at=COALESCE(sent_at, now()), last_error='confirmed_by_admin', updated_at=now()
      WHERE id=$1 AND status IN ('unknown','dead')`, [id])
    : await pool.query(`UPDATE email_sends SET status='failed', attempts=0, next_attempt_at=now(), last_error='released_by_admin', updated_at=now()
      WHERE id=$1 AND status IN ('unknown','dead')`, [id])
  return (rowCount ?? 0) > 0
}

type HealthReader = {query: (text: string) => Promise<{rows: Array<{unknown: number; stuck: number}>}>}
export async function emailHealth(db: HealthReader) {
  const {rows: [row]} = await db.query(`
    SELECT count(*) FILTER (WHERE status='unknown')::int AS unknown,
      count(*) FILTER (WHERE status='sending' AND updated_at < now() - interval '${stuckSendingMinutes} minutes')::int AS stuck
    FROM email_sends`)
  return row
}

export async function unsubscribeEnrollment(pool: Pool, userId: number, courseId: number) {
  const {rowCount} = await pool.query(`UPDATE enrollments SET emails_unsubscribed_at=now(), updated_at=now()
    WHERE user_id=$1 AND course_id=$2 AND emails_unsubscribed_at IS NULL`, [userId, courseId])
  return (rowCount ?? 0) > 0
}
