import { inTransaction, type Pool } from '../database/transaction.ts'
import type { EmailConfig } from './config.ts'
import { courseUrl, unsubscribeUrl } from './links.ts'
import type { EmailProvider } from './provider.ts'
import { contentProblems, firstName, renderEmail } from './render.ts'
import { defaultWindowHours, isOpen, qualifies, windowEnd, type Timing, type Trigger } from './schedule.ts'
import { lockSuppressionAddressSql } from './normalize-address.ts'
import { activeSuppressionSql } from './suppression.ts'

export const sendBatch = 200
export const maxSendAttempts = 3
export const stuckSendingMinutes = 15
// Brevo deduplicates a repeated idempotency key for 30 minutes. An admin may release an unknown
// delivery without confirming it was not delivered only while the retry can still reach Brevo inside
// that window; 5 minutes of margin cover the cron interval and clock skew.
export const dedupeWindowMinutes = 25
export function retryDelaySeconds(attempts: number) {
  return 300 * attempts
}

type Template = {id: number; course_id: number; key: string; trigger: Trigger; send_at: Date | null; send_until: Date | null;
  not_before: Date | null; subject: string; body: string; cta_label: string | null; cta_url: string | null; course_title: string}
type Candidate = {user_id: number; created_at: Date; email: string; name: string | null; send_id: number | null}
// Everything delivery uses comes from the claim statement, read at the moment the row was claimed.
type Claim = {id: number; attempts: number; idempotency_key: string; email: string; name: string | null; allowed: boolean;
  subject: string; body: string; cta_label: string | null; cta_url: string | null; course_title: string; deadline: Date | null}
type Stats = {due: number; sent: number; failed: number; unknown: number; expired: number; skipped: number}
export type EmailRunSummary = {disabled?: boolean; heldAsUnknown: number; templates: Record<string, Stats>; dryRun: boolean}

function timing(template: Template): Timing {
  return {trigger: template.trigger, sendAt: template.send_at, sendUntil: template.send_until, notBefore: template.not_before}
}

// Rechecked atomically when a delivery is claimed, using the database clock at that moment:
// the template is approved and its window open, the course is published, and the learner is
// active, enrolled, not revoked, not unsubscribed, not on the global suppression list, and (when set) allowlisted. $1 = template id,
// $2 = user id, $3 = allowlist or null.
const deadline = `COALESCE(t.send_until, CASE WHEN t.trigger='scheduled' THEN t.send_at + interval '${defaultWindowHours} hours' END, 'infinity'::timestamptz)`
const allowed = `($3::text[] IS NULL OR normalize_email_address(u.email) = ANY($3::text[]))`
const claimed = `normalize_email_address(u.email) AS email, u.name, ${allowed} AS allowed, t.subject, t.body, t.cta_label, t.cta_url, c.title AS course_title,
  NULLIF(${deadline}, 'infinity'::timestamptz) AS deadline`
// Reads the claimed row's recipient and template in the same statement as the claim. Within one
// statement every subquery sees the same snapshot, so these are the values the claim rechecked.
const fromClaim = `SELECT k.id, k.attempts, k.idempotency_key, ${claimed}
  FROM k JOIN course_emails t ON t.id=k.course_email_id JOIN courses c ON c.id=t.course_id JOIN users u ON u.id=k.user_id`
// Skipping suppressed addresses is an outbox-job change; deploying this requires an outbox deploy.
const notSuppressed = activeSuppressionSql('u.email')
const eligible = `
  FROM course_emails t
  JOIN courses c ON c.id=t.course_id AND c.state='published'
  JOIN enrollments e ON e.course_id=t.course_id AND e.user_id=$2 AND e.revoked_at IS NULL AND e.emails_unsubscribed_at IS NULL
  JOIN users u ON u.id=e.user_id AND u.role='learner' AND NOT u.disabled
  WHERE t.id=$1 AND t.status='approved'
    AND (t.trigger='enrollment' OR t.send_at <= clock_timestamp())
    AND clock_timestamp() < ${deadline}
    AND e.created_at < ${deadline}
    AND (t.trigger<>'enrollment' OR t.not_before IS NULL OR e.created_at >= t.not_before)
    AND ${allowed}
    AND ${notSuppressed}`

// A row left in 'sending' means the process died mid-delivery; the provider may have sent it.
export async function holdInterruptedSends(pool: Pool) {
  const {rowCount} = await pool.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='interrupted', updated_at=now()
    WHERE status='sending' AND updated_at < now() - interval '${stuckSendingMinutes} minutes'`)
  // An unconfirmed admin resend that did not go out while Brevo could still deduplicate it is
  // ambiguous again: hold it until an admin confirms the original was not delivered.
  const {rowCount: lapsed} = await pool.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='resend_window_passed', updated_at=now()
    WHERE status='failed' AND dedupe_until IS NOT NULL AND dedupe_until <= now()`)
  return (rowCount ?? 0) + (lapsed ?? 0)
}

// Sends every approved, open course email to each eligible enrollment at most once. The
// (course_email_id, user_id) unique index is the idempotency key. A row is committed as 'sending'
// before the provider call; an ambiguous outcome is held as 'unknown' for an admin, never resent.
export type WorkEmailsHooks = {
  // Tests use this to enter the window after a row is claimed as 'sending' and
  // before the per-address suppression lock is taken.
  afterClaim?: (claim: {id: number; email: string}) => Promise<void>
}

export async function workEmails(pool: Pool, config: EmailConfig, provider: EmailProvider, now = new Date(),
  clock: () => Date = () => new Date(), hooks: WorkEmailsHooks = {}): Promise<EmailRunSummary> {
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
        AND ($8::text[] IS NULL OR normalize_email_address(u.email) = ANY($8::text[]))
        AND ${notSuppressed}
      ORDER BY e.created_at, e.user_id LIMIT $7`,
    [template.id, template.course_id, maxSendAttempts, now, template.trigger === 'enrollment' ? template.not_before : null, end, remaining, config.allowlist])
    for (const candidate of candidates) {
      if (!qualifies(when, candidate.created_at, now)) continue
      stats.due++
      if (provider.dryRun) {
        renderEmail({subject: template.subject, body: template.body, ctaLabel: template.cta_label, ctaUrl: template.cta_url},
          {firstName: firstName(candidate.name), courseTitle: template.course_title, courseUrl: courseUrl(serverURL, template.course_id),
            unsubscribeUrl: unsubscribeUrl(serverURL, linkSecret, candidate.user_id, template.course_id)})
        continue
      }
      // The claim rechecks eligibility, approval, the window and the allowlist, and returns the
      // recipient, template content and deadline as they are now. Delivery uses only those values.
      const {rows: [claim]} = candidate.send_id === null
        ? await pool.query<Claim>(`
          WITH k AS (
            INSERT INTO email_sends(course_email_id, user_id, course_id, status, attempts, next_attempt_at, first_attempted_at)
            SELECT t.id, e.user_id, t.course_id, 'sending', 1, now(), now() ${eligible}
            ON CONFLICT (course_email_id, user_id) DO NOTHING RETURNING id, attempts, idempotency_key, course_email_id, user_id)
          ${fromClaim}`,
        [template.id, candidate.user_id, config.allowlist])
        : await pool.query<Claim>(`
          WITH k AS (
            UPDATE email_sends s SET status='sending', attempts=s.attempts+1, first_attempted_at=COALESCE(s.first_attempted_at, now()), updated_at=now()
            WHERE s.id=$4 AND s.course_email_id=$1 AND s.user_id=$2 AND s.status='failed' AND s.attempts < $5
              AND s.next_attempt_at <= clock_timestamp() AND (s.dedupe_until IS NULL OR clock_timestamp() < s.dedupe_until)
              AND EXISTS (SELECT 1 ${eligible})
            RETURNING id, attempts, idempotency_key, course_email_id, user_id)
          ${fromClaim}`,
        [template.id, candidate.user_id, config.allowlist, candidate.send_id, maxSendAttempts])
      if (!claim) continue
      remaining--
      const content = {subject: claim.subject, body: claim.body, ctaLabel: claim.cta_label, ctaUrl: claim.cta_url}
      if (!claim.allowed || contentProblems(content).length) {
        // Unreachable while the claim enforces both, but nothing went to the provider: release the claim.
        stats.skipped++
        await pool.query(`UPDATE email_sends SET status='failed', attempts=attempts-1, last_error='blocked_at_claim', next_attempt_at=now(), updated_at=now()
          WHERE id=$1`, [claim.id])
        continue
      }
      if (claim.deadline && clock() >= claim.deadline) {
        stats.expired++
        await pool.query(`UPDATE email_sends SET status='expired', last_error='window_closed', updated_at=now() WHERE id=$1`, [claim.id])
        continue
      }
      const link = unsubscribeUrl(serverURL, linkSecret, candidate.user_id, template.course_id)
      const rendered = renderEmail(content,
        {firstName: firstName(claim.name), courseTitle: claim.course_title, courseUrl: courseUrl(serverURL, template.course_id), unsubscribeUrl: link})
      if (hooks.afterClaim) await hooks.afterClaim(claim)
      // Re-check suppression under the same per-address advisory lock that addSuppression
      // takes, so a suppression that commits after the claim either waits for this send
      // to finish or is visible here and the delivery is marked skipped. The transaction
      // (and therefore the lock) stays open during provider.send(); it is bounded by the
      // provider abort of 15 seconds (emailProviderTimeoutMs) plus the status write.
      const outcome = await inTransaction(pool, async db => {
        await db.query(lockSuppressionAddressSql, [claim.email])
        const {rows: suppressedRows} = await db.query(
          `SELECT 1 FROM email_suppressions WHERE cleared_at IS NULL AND email = normalize_email_address($1) LIMIT 1`,
          [claim.email],
        )
        if (suppressedRows.length) {
          await db.query(`UPDATE email_sends SET status='skipped', last_error='suppressed', updated_at=now() WHERE id=$1`, [claim.id])
          return 'skipped' as const
        }
        // The claim checked both deadlines before hooks.afterClaim and before this lock,
        // either of which can wait. Recheck here so a deadline that passed while waiting never sends.
        if (claim.deadline && clock() >= claim.deadline) {
          await db.query(`UPDATE email_sends SET status='expired', last_error='window_closed', updated_at=now() WHERE id=$1`, [claim.id])
          return 'expired' as const
        }
        const {rows: [dedupe]} = await db.query<{dedupe_until: Date | null}>(
          'SELECT dedupe_until FROM email_sends WHERE id=$1', [claim.id])
        if (dedupe?.dedupe_until && clock() >= dedupe.dedupe_until) {
          await db.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='resend_window_passed', updated_at=now() WHERE id=$1`, [claim.id])
          return 'unknown' as const
        }
        const result = await provider.send({...rendered, to: {email: claim.email, name: claim.name ?? ''},
          unsubscribeUrl: link, tags: ['course-' + template.course_id, template.key], idempotencyKey: claim.idempotency_key})
        if (result.ok) {
          await db.query(`UPDATE email_sends SET status='sent', sent_at=now(), provider_message_id=$2, last_error=$3, updated_at=now() WHERE id=$1`,
            [claim.id, result.messageId, result.note ?? null])
          return 'sent' as const
        }
        if (result.outcome === 'unknown') {
          await db.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error=$2, updated_at=now() WHERE id=$1`, [claim.id, result.code])
          return 'unknown' as const
        }
        const dead = result.outcome === 'rejected' || claim.attempts >= maxSendAttempts
        await db.query(`UPDATE email_sends SET status=$2, last_error=$3, next_attempt_at=now()+($4 * interval '1 second'), updated_at=now() WHERE id=$1`,
          [claim.id, dead ? 'dead' : 'failed', result.code, retryDelaySeconds(claim.attempts)])
        return 'failed' as const
      })
      if (outcome === 'skipped') stats.skipped++
      else if (outcome === 'sent') stats.sent++
      else if (outcome === 'unknown') stats.unknown++
      else if (outcome === 'expired') stats.expired++
      else stats.failed++
      if (remaining <= 0) break
    }
  }
  return summary
}

// Admin reconciliation for held deliveries. 'sent' records a delivery confirmed in the provider log.
// 'resend' releases it for one more attempt with the same idempotency key. Releasing an 'unknown'
// delivery needs the admin's confirmation that the Brevo log shows it was NOT delivered, unless Brevo
// can still deduplicate the key (within dedupeWindowMinutes of the first attempt); such an unconfirmed
// release lapses back to 'unknown' if it is not retried inside that window. delivery_uncertain is set
// whenever a row becomes 'unknown' and survives later retry failures: a 'dead' row whose original
// delivery is still unresolved is not safe, so it needs the same confirmation outside the window.
// Only 'sent' or a confirmed resend clears it. Every resolution records
// the admin and the time. A 'dead' row without delivery_uncertain was refused by the provider every
// time, so it needs no confirmation.
export type Resolution = {resolution: 'sent' | 'resend'; adminId: number; confirmedNotDelivered?: boolean}
export type ResolveResult = 'resolved' | 'unchanged' | 'confirmation_required'
export async function resolveEmailSend(pool: Pool, id: number, {resolution, adminId, confirmedNotDelivered = false}: Resolution): Promise<ResolveResult> {
  if (resolution === 'sent') {
    const {rowCount} = await pool.query(`UPDATE email_sends SET status='sent', sent_at=COALESCE(sent_at, now()), last_error='confirmed_by_admin',
      delivery_uncertain=false, resolved_by_id=$2, resolved_at=now(), updated_at=now() WHERE id=$1 AND status IN ('unknown','dead')`, [id, adminId])
    return (rowCount ?? 0) > 0 ? 'resolved' : 'unchanged'
  }
  const window = `s.first_attempted_at + interval '${dedupeWindowMinutes} minutes'`
  const {rows: [row]} = await pool.query<{released: boolean; held: boolean}>(`
    WITH target AS (SELECT id, status, delivery_uncertain OR status='unknown' AS uncertain FROM email_sends WHERE id=$1 AND status IN ('unknown','dead') FOR UPDATE),
    released AS (
      UPDATE email_sends s SET status='failed', attempts=0, next_attempt_at=now(), last_error='released_by_admin',
        resolved_by_id=$2, resolved_at=now(), resend_confirmed_not_delivered=$3,
        delivery_uncertain=target.uncertain AND NOT $3,
        dedupe_until=CASE WHEN target.uncertain AND NOT $3 THEN ${window} END, updated_at=now()
      FROM target WHERE s.id=target.id
        AND (NOT target.uncertain OR $3 OR (s.first_attempted_at IS NOT NULL AND now() < ${window}))
      RETURNING s.id)
    SELECT EXISTS (SELECT 1 FROM released) AS released, EXISTS (SELECT 1 FROM target) AS held`, [id, adminId, confirmedNotDelivered])
  return row.released ? 'resolved' : row.held ? 'confirmation_required' : 'unchanged'
}

type HealthReader = {query: (text: string) => Promise<{rows: Array<{unknown: number; stuck: number}>}>}
export async function emailHealth(db: HealthReader) {
  const {rows: [row]} = await db.query(`
    SELECT count(*) FILTER (WHERE status='unknown' OR (status='dead' AND delivery_uncertain))::int AS unknown,
      count(*) FILTER (WHERE status='sending' AND updated_at < now() - interval '${stuckSendingMinutes} minutes')::int AS stuck
    FROM email_sends`)
  return row
}

export async function unsubscribeEnrollment(pool: Pool, userId: number, courseId: number) {
  const {rowCount} = await pool.query(`UPDATE enrollments SET emails_unsubscribed_at=now(), updated_at=now()
    WHERE user_id=$1 AND course_id=$2 AND emails_unsubscribed_at IS NULL`, [userId, courseId])
  return (rowCount ?? 0) > 0
}
